import { businessRule, conflict, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import type { Decimal } from '../../../common/money/money.js';
import { dec, toAmountString } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { addDays, fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import { Prisma } from '../../../generated/tenant/client.js';
import { ledgerService, postingService } from '../../accounting/index.js';
import { customerService, type CustomerFull } from '../../customers/index.js';
import { stockService } from '../../inventory/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { movesMoney } from '../../shared/document-posting.js';
import { settle } from '../../shared/settlement.js';
import { storedLineAsInput } from '../../shared/stored-lines.js';
import { OPEN_STATUSES, paymentStatus } from '../domain/invoice-status.js';
import { salesAmountsOf } from '../domain/amounts.js';
import { salesPostingLines } from '../domain/posting.js';
import { SalesEvents } from '../events/sales.events.js';
import { InvoiceRepository, type InvoiceFilter, type InvoiceFull } from '../repositories/invoice.repository.js';
import { checkSalesOrderLinks, refreshSalesOrderStatus, releaseEstimate } from './order-links.js';
import { computeSalesDocument } from './sales-document.js';
import type { InvoiceCreateInput, InvoiceUpdateInput } from '../validators/sales.schema.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';
import { assertGstAllowsDocumentChange } from '../../gst/index.js';

registerUniqueConstraint('invoices_number_key', 'An invoice with this number already exists.', 'invoiceNumber');

type AddressSnapshot = Prisma.InputJsonObject | null;

function addressSnapshot(c: CustomerFull, kind: 'billing' | 'shipping'): AddressSnapshot {
  const a = c.addresses.find((x) => x.kind === kind && x.isDefault) ?? c.addresses.find((x) => x.kind === kind);
  if (!a) return null;
  return { attention: a.attention, line1: a.line1, line2: a.line2, city: a.city, stateCode: a.stateCode, postalCode: a.postalCode, country: a.country };
}

/**
 * Module 3 — sales invoices. Lifecycle: draft → approved (posted) → sent →
 * partially paid → paid; approved/sent invoices without payments can be voided
 * (posting reversed). Only drafts are edited or deleted.
 *
 * An invoice may come from an estimate (estimateId) and its lines may bill
 * lines of one confirmed sales order (salesOrderLineId): quantities are
 * checked against what is left on the order, the order closes itself when
 * fully invoiced and reopens when such an invoice is voided.
 *
 * Posting at approval (through the accounting engine):
 *   Dr Accounts Receivable (customer)  total
 *   Cr income account(s)               taxable value per account
 *   Cr Output CGST / SGST / IGST       tax per component
 *   Dr/Cr Rounding Off                 round-off, if any
 */
export class InvoiceService {
  constructor(private readonly repo = new InvoiceRepository()) {}

  async create(ctx: ServiceContext, input: InvoiceCreateInput): Promise<InvoiceFull> {
    return inTransaction(ctx.db, (tx) => this.createIn({ ...ctx, db: tx }, input));
  }

  /** Creates a draft inside the caller's transaction (estimate and sales order conversion). */
  async createIn(ctx: TxContext, input: InvoiceCreateInput, origin: { estimateId?: string } = {}): Promise<InvoiceFull> {
    const prepared = await this.prepare(ctx, input);
    const invoiceNumber = input.invoiceNumber ?? (await settingsService.nextNumber(ctx, 'invoice'));
    const invoice = await this.repo.create(
      ctx.db,
      { ...prepared.header, organisationId: ctx.organisationId, invoiceNumber, status: 'draft', estimateId: origin.estimateId ?? null },
      prepared.lineRows(ctx.organisationId),
    );
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, {
      action: 'invoice.created',
      entityType: 'invoice',
      entityId: invoice.id,
      metadata: { invoiceNumber, total: money(invoice.total), ...(origin.estimateId ? { estimateId: origin.estimateId } : {}), ...(invoice.salesOrderId ? { salesOrderId: invoice.salesOrderId } : {}) },
    });
    return invoice;
  }

  async update(ctx: ServiceContext, id: string, input: InvoiceUpdateInput): Promise<InvoiceFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition('Invoice', before.status, 'edited (only drafts can be edited; void the invoice or issue a credit note)');
      const merged: InvoiceCreateInput = {
        customerId: input.customerId ?? before.customerId,
        invoiceDate: input.invoiceDate ?? fromDbDate(before.invoiceDate),
        dueDate: input.dueDate === undefined ? (input.invoiceDate || input.paymentTermDays !== undefined ? undefined : fromDbDate(before.dueDate)) : input.dueDate,
        paymentTermDays: input.paymentTermDays ?? before.paymentTermDays,
        orderNumber: input.orderNumber === undefined ? before.orderNumber : input.orderNumber,
        placeOfSupply: input.placeOfSupply ?? (input.customerId ? undefined : before.placeOfSupply),
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        terms: input.terms === undefined ? before.terms : input.terms,
        warehouseId: input.warehouseId === undefined ? before.warehouseId : input.warehouseId,
        lines: input.lines ?? before.lines.map((l) => ({ ...storedLineAsInput(l), salesOrderLineId: l.salesOrderLineId })),
      };
      const prepared = await this.prepare(txc, merged, id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, ...(input.invoiceNumber ? { invoiceNumber: input.invoiceNumber } : {}) }), true, 'Invoice');
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'invoice.updated',
        entityType: 'invoice',
        entityId: id,
        changes: { total: { from: money(before.total), to: money(after.total) }, customerId: { from: before.customerId, to: after.customerId } },
      });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const inv = await this.locked({ ...ctx, db: tx }, id);
      if (inv.status !== 'draft') throw invalidTransition('Invoice', inv.status, 'deleted (only drafts can be deleted; void it instead)');
      await this.repo.delete(tx, ctx.organisationId, id);
      if (inv.estimateId) await releaseEstimate(tx, ctx.organisationId, inv.estimateId);
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'invoice', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'invoice.deleted', entityType: 'invoice', entityId: id, metadata: { invoiceNumber: inv.invoiceNumber } });
    });
  }

  /** Approves a draft and posts it to the ledger in the same transaction. */
  async approve(ctx: ServiceContext, id: string, version: number): Promise<InvoiceFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const inv = await this.locked(txc, id);
      if (inv.status !== 'draft') throw invalidTransition('Invoice', inv.status, 'approved');
      if (inv.version !== version) throw conflict('Invoice was changed by someone else. Reload it and try again.');
      await assertGstAllowsDocumentChange(txc, { type: 'invoice', id, date: inv.invoiceDate, action: 'approve' });
      const customer = await customerService.requireActive(txc, inv.customerId);
      await this.checkCreditLimit(txc, customer, money(inv.total));
      // The order may have been closed or voided since the draft was saved.
      await checkSalesOrderLinks(txc, { customerId: inv.customerId, invoiceId: id, lines: inv.lines.map((l) => ({ salesOrderLineId: l.salesOrderLineId, quantity: l.quantity.toString() })) });
      await this.post(txc, inv);
      // Tracked items leave the warehouse; cost of goods sold is posted as a separate stock journal.
      await stockService.documentApproved(txc, 'invoice', { id, number: inv.invoiceNumber, date: inv.invoiceDate, warehouseId: inv.warehouseId, lines: inv.lines });
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'approved', approvedAt: new Date() }), true, 'Invoice');
      if (inv.salesOrderId) await refreshSalesOrderStatus(txc, inv.salesOrderId);
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'invoice.approved', entityType: 'invoice', entityId: id, metadata: { invoiceNumber: inv.invoiceNumber, total: money(inv.total) } });
      await this.emit(txc, SalesEvents.invoiceApproved.eventType, after, `invoice:${id}:approved`);
      return after;
    });
  }

  /** Records that the invoice was sent to the customer (e-mail delivery is a separate integration). */
  async markSent(ctx: ServiceContext, id: string): Promise<InvoiceFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const inv = await this.locked(txc, id);
      if (inv.status === 'draft' || inv.status === 'void') throw invalidTransition('Invoice', inv.status, 'sent');
      if (inv.sentAt) return inv;
      const status = inv.status === 'approved' ? 'sent' : inv.status;
      await this.repo.update(tx, ctx.organisationId, id, inv.version, { sentAt: new Date(), status });
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'invoice.sent', entityType: 'invoice', entityId: id });
      await this.emit(txc, SalesEvents.invoiceSent.eventType, after, `invoice:${id}:sent`);
      return after;
    });
  }

  /** Voids an unpaid invoice: its posting is reversed on the invoice date (refused if that date is locked). */
  async void(ctx: ServiceContext, id: string, reason: string): Promise<InvoiceFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const inv = await this.locked(txc, id);
      if (!OPEN_STATUSES.includes(inv.status) && inv.status !== 'paid') throw invalidTransition('Invoice', inv.status, 'void');
      if (!dec(money(inv.amountPaid)).isZero()) throw conflict('Payments are applied to this invoice; void those payments first.');
      await assertGstAllowsDocumentChange(txc, { type: 'invoice', id, date: inv.invoiceDate, action: 'void' });
      const posting = await postingService.activePostingFor(txc, 'invoice', id);
      if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(inv.invoiceDate), reason: `Invoice ${inv.invoiceNumber} voided: ${reason}`, idempotencyKey: `invoice:${id}:void` });
      await stockService.documentVoided(txc, 'invoice', id);
      await this.repo.update(tx, ctx.organisationId, id, inv.version, { status: 'void', voidedAt: new Date(), voidReason: reason });
      if (inv.salesOrderId) await refreshSalesOrderStatus(txc, inv.salesOrderId);
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'invoice.voided', entityType: 'invoice', entityId: id, metadata: { reason } });
      await this.emit(txc, SalesEvents.invoiceVoided.eventType, after, `invoice:${id}:voided`);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<InvoiceFull> {
    const inv = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!inv) throw notFound('Invoice');
    return inv;
  }

  /** The invoice, or null when it does not exist in this organisation (for references in request bodies). */
  find(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<InvoiceFull | null> {
    return this.repo.find(ctx.db, ctx.organisationId, id);
  }

  list(ctx: ServiceContext, f: InvoiceFilter, sort: Parameters<InvoiceRepository['list']>[3], page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, sort, offsetOf(page), page.pageSize);
  }

  /**
   * Applies (positive) or removes (negative) a payment amount. Called by the
   * payment service inside its transaction; the invoice row is locked first so
   * concurrent payments cannot over-apply.
   */
  applyPayment(ctx: TxContext, invoiceId: string, customerId: string, amount: Decimal): Promise<InvoiceFull> {
    return this.settleWith(ctx, invoiceId, customerId, amount, 'payment');
  }

  /** Applies (positive) or removes (negative) part of a credit note's balance. */
  applyCredit(ctx: TxContext, invoiceId: string, customerId: string, amount: Decimal): Promise<InvoiceFull> {
    return this.settleWith(ctx, invoiceId, customerId, amount, 'credit');
  }

  // ---- internals ----------------------------------------------------------------

  private async settleWith(ctx: TxContext, invoiceId: string, customerId: string, amount: Decimal, source: 'payment' | 'credit'): Promise<InvoiceFull> {
    const inv = await this.locked(ctx, invoiceId);
    if (inv.customerId !== customerId) throw businessRule('invoice_other_customer', `Invoice ${inv.invoiceNumber} belongs to another customer.`);
    if (amount.gt(0) && !OPEN_STATUSES.includes(inv.status)) throw businessRule('invoice_not_open', `Invoice ${inv.invoiceNumber} is ${inv.status} and cannot be settled.`);
    const { paid, balance } = settle({ number: `invoice ${inv.invoiceNumber}`, total: money(inv.total), amountPaid: money(inv.amountPaid), balanceDue: money(inv.balanceDue) }, amount);
    const credits = source === 'credit' ? dec(money(inv.creditsApplied)).plus(amount) : dec(money(inv.creditsApplied));
    const status = paymentStatus({ amountPaidZero: paid.isZero(), balanceDueZero: balance.isZero(), sent: inv.sentAt !== null });
    await this.repo.update(ctx.db, ctx.organisationId, invoiceId, inv.version, { amountPaid: toAmountString(paid), creditsApplied: toAmountString(credits), balanceDue: toAmountString(balance), status });
    const after = await this.get(ctx, invoiceId);
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType: SalesEvents.invoicePaymentApplied.eventType,
      aggregateType: 'invoice',
      aggregateId: invoiceId,
      idempotencyKey: `invoice:${invoiceId}:settlement:v${String(after.version)}`,
      correlationId: ctx.actor.requestId,
      payload: { invoiceId, invoiceNumber: after.invoiceNumber, customerId, total: money(after.total), status: after.status, amountApplied: toAmountString(amount), balanceDue: money(after.balanceDue), source },
    });
    return after;
  }

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<InvoiceFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Invoice');
    return this.get(ctx, id);
  }

  /**
   * Validates the customer and the sales order links and computes header and
   * lines (server-side totals; client totals are never trusted).
   */
  private async prepare(ctx: TxContext, input: InvoiceCreateInput, invoiceId?: string) {
    const customer = await customerService.requireActive(ctx, input.customerId);
    const salesOrderId = await checkSalesOrderLinks(ctx, { customerId: customer.id, invoiceId, lines: input.lines });
    const invoiceDate = input.invoiceDate ?? todayIst();
    const terms = input.paymentTermDays ?? customer.paymentTermDays ?? (await settingsService.defaultTermDays(ctx.db, ctx.organisationId));
    const dueDate = input.dueDate ?? addDays(invoiceDate, terms);
    if (dueDate < invoiceDate) throw businessRule('due_before_date', 'The due date cannot be before the invoice date.');
    const doc = await computeSalesDocument(ctx, customer, input);
    return {
      computed: doc.computed,
      header: {
        ...doc.header,
        customerId: customer.id,
        salesOrderId,
        invoiceDate: toDbDate(invoiceDate),
        dueDate: toDbDate(dueDate),
        paymentTermDays: terms,
        orderNumber: input.orderNumber ?? null,
        billingAddress: addressSnapshot(customer, 'billing') ?? Prisma.DbNull,
        shippingAddress: addressSnapshot(customer, 'shipping') ?? Prisma.DbNull,
        amountPaid: '0',
        balanceDue: doc.header.total,
        notes: input.notes ?? doc.settings.invoiceNotes,
        terms: input.terms ?? doc.settings.invoiceTerms,
        warehouseId: await stockService.documentWarehouse(ctx, input.warehouseId),
      },
      lineRows: (organisationId: number) => doc.lineRows(organisationId).map((row, i) => ({ ...row, salesOrderLineId: input.lines[i]?.salesOrderLineId ?? null })),
    };
  }

  private async checkCreditLimit(ctx: TxContext, customer: CustomerFull, invoiceTotal: string): Promise<void> {
    if (customer.creditLimit === null) return;
    const outstanding = await ledgerService.partyBalance(ctx.db, ctx.organisationId, 'customer', customer.id, '9999-12-31');
    const after = dec(outstanding).plus(dec(invoiceTotal));
    if (after.gt(dec(money(customer.creditLimit)))) {
      throw businessRule('credit_limit_exceeded', `Approving this invoice takes ${customer.displayName} to ${toAmountString(after)}, above the credit limit of ${money(customer.creditLimit)}.`, {
        creditLimit: money(customer.creditLimit),
        outstanding,
      });
    }
  }

  private async post(ctx: TxContext, inv: InvoiceFull): Promise<void> {
    const lines = salesPostingLines(salesAmountsOf(inv, `Invoice ${inv.invoiceNumber}`));
    if (!movesMoney(lines)) return; // nothing to post for a zero-value invoice
    await postingService.post(ctx, {
      sourceModule: 'sales',
      sourceType: 'invoice',
      sourceId: inv.id,
      sourceNumber: inv.invoiceNumber,
      idempotencyKey: `invoice:${inv.id}:post`,
      transactionDate: fromDbDate(inv.invoiceDate),
      description: `Invoice ${inv.invoiceNumber} to ${inv.customer.displayName}`,
      reference: inv.orderNumber,
      lines,
    });
  }

  private async emit(ctx: TxContext, eventType: string, inv: InvoiceFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'invoice',
      aggregateId: inv.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { invoiceId: inv.id, invoiceNumber: inv.invoiceNumber, customerId: inv.customerId, total: money(inv.total), status: inv.status },
    });
  }
}

export const invoiceService = new InvoiceService();
