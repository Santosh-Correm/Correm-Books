import { businessRule, conflict, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import type { Decimal } from '../../../common/money/money.js';
import { dec, toAmountString } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { addDays, fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { BillStatus } from '../../../generated/tenant/client.js';
import { postingService } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { movesMoney } from '../../shared/document-posting.js';
import { settle } from '../../shared/settlement.js';
import { storedLineAsInput } from '../../shared/stored-lines.js';
import { vendorService } from '../../vendors/index.js';
import { purchaseAmountsOf } from '../domain/amounts.js';
import { purchasePostingLines } from '../domain/posting.js';
import { PurchaseEvents } from '../events/purchases.events.js';
import { BillRepository, type BillFilter, type BillFull } from '../repositories/bill.repository.js';
import { checkPurchaseOrderLinks, refreshPurchaseOrderStatus } from './order-links.js';
import { computePurchaseDocument } from './purchase-document.js';
import type { BillCreateInput, BillUpdateInput } from '../validators/purchases.schema.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';
import { stockService } from '../../inventory/index.js';

registerUniqueConstraint('bills_vendor_number_key', 'This vendor already has a bill with this number (possible duplicate entry).', 'billNumber');

const OPEN: readonly BillStatus[] = ['open', 'partially_paid'];

/**
 * Module 4 — bills (vendor invoices). Lifecycle: draft → open (approved and
 * posted) → partially paid → paid; an open bill without payments can be voided.
 * Bill lines may bill lines of one issued purchase order (purchaseOrderLineId);
 * the order closes itself when fully billed and reopens when such a bill is voided.
 *
 * Posting at approval:
 *   Dr expense/asset account(s)       taxable value (plus the tax when it cannot be claimed)
 *   Dr Input CGST / SGST / IGST       tax, when the organisation can claim input tax credit
 *   Cr GST Payable (reverse charge)   tax, for reverse-charge bills
 *   Cr Accounts Payable (vendor)      bill total (excludes reverse-charge tax)
 *   Dr/Cr Rounding Off                round-off, if any
 */
export class BillService {
  constructor(private readonly repo = new BillRepository()) {}

  async create(ctx: ServiceContext, input: BillCreateInput): Promise<BillFull> {
    return inTransaction(ctx.db, (tx) => this.createIn({ ...ctx, db: tx }, input));
  }

  /** Creates a draft inside the caller's transaction (purchase order conversion). */
  async createIn(ctx: TxContext, input: BillCreateInput): Promise<BillFull> {
    const prepared = await this.prepare(ctx, input);
    const bill = await this.repo.create(ctx.db, { ...prepared.header, organisationId: ctx.organisationId, billNumber: input.billNumber, status: 'draft' }, prepared.lineRows(ctx.organisationId));
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, {
      action: 'bill.created',
      entityType: 'bill',
      entityId: bill.id,
      metadata: { billNumber: bill.billNumber, total: money(bill.total), ...(bill.purchaseOrderId ? { purchaseOrderId: bill.purchaseOrderId } : {}) },
    });
    return bill;
  }

  async update(ctx: ServiceContext, id: string, input: BillUpdateInput): Promise<BillFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition('Bill', before.status, 'edited (only drafts can be edited; void the bill instead)');
      const merged: BillCreateInput = {
        vendorId: input.vendorId ?? before.vendorId,
        billNumber: input.billNumber ?? before.billNumber,
        billDate: input.billDate ?? fromDbDate(before.billDate),
        dueDate: input.dueDate === undefined ? (input.billDate || input.paymentTermDays !== undefined ? undefined : fromDbDate(before.dueDate)) : input.dueDate,
        paymentTermDays: input.paymentTermDays ?? before.paymentTermDays,
        orderNumber: input.orderNumber === undefined ? before.orderNumber : input.orderNumber,
        sourceOfSupply: input.sourceOfSupply ?? (input.vendorId ? undefined : before.sourceOfSupply),
        reverseCharge: input.reverseCharge ?? before.reverseCharge,
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        warehouseId: input.warehouseId === undefined ? before.warehouseId : input.warehouseId,
        lines: input.lines ?? before.lines.map((l) => ({ ...storedLineAsInput(l), purchaseOrderLineId: l.purchaseOrderLineId })),
      };
      const prepared = await this.prepare(txc, merged, id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, billNumber: merged.billNumber }), true, 'Bill');
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'bill.updated',
        entityType: 'bill',
        entityId: id,
        changes: { total: { from: money(before.total), to: money(after.total) }, vendorId: { from: before.vendorId, to: after.vendorId } },
      });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const bill = await this.locked({ ...ctx, db: tx }, id);
      if (bill.status !== 'draft') throw invalidTransition('Bill', bill.status, 'deleted (only drafts can be deleted; void it instead)');
      await this.repo.delete(tx, ctx.organisationId, id);
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'bill', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bill.deleted', entityType: 'bill', entityId: id, metadata: { billNumber: bill.billNumber } });
    });
  }

  /** Approves a draft (status "open") and posts it in the same transaction. */
  async approve(ctx: ServiceContext, id: string, version: number): Promise<BillFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const bill = await this.locked(txc, id);
      if (bill.status !== 'draft') throw invalidTransition('Bill', bill.status, 'approved');
      if (bill.version !== version) throw conflict('Bill was changed by someone else. Reload it and try again.');
      await vendorService.requireActive(txc, bill.vendorId);
      // The order may have been closed or cancelled since the draft was saved.
      await checkPurchaseOrderLinks(txc, { vendorId: bill.vendorId, billId: id, lines: bill.lines.map((l) => ({ purchaseOrderLineId: l.purchaseOrderLineId, quantity: l.quantity.toString() })) });
      await this.post(txc, bill);
      await stockService.documentApproved(txc, 'bill', { id, number: bill.billNumber, date: bill.billDate, warehouseId: bill.warehouseId, lines: bill.lines });
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'open', approvedAt: new Date() }), true, 'Bill');
      if (bill.purchaseOrderId) await refreshPurchaseOrderStatus(txc, bill.purchaseOrderId);
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bill.approved', entityType: 'bill', entityId: id, metadata: { billNumber: bill.billNumber, total: money(bill.total) } });
      await this.emit(txc, PurchaseEvents.billApproved.eventType, after, `bill:${id}:approved`);
      return after;
    });
  }

  /** Voids an unpaid bill: its posting is reversed on the bill date (refused if that date is locked). */
  async void(ctx: ServiceContext, id: string, reason: string): Promise<BillFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const bill = await this.locked(txc, id);
      if (!OPEN.includes(bill.status) && bill.status !== 'paid') throw invalidTransition('Bill', bill.status, 'void');
      if (!dec(money(bill.amountPaid)).isZero()) throw conflict('Payments are applied to this bill; void those payments first.');
      const posting = await postingService.activePostingFor(txc, 'bill', id);
      if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(bill.billDate), reason: `Bill ${bill.billNumber} voided: ${reason}`, idempotencyKey: `bill:${id}:void` });
      await stockService.documentVoided(txc, 'bill', id);
      await this.repo.update(tx, ctx.organisationId, id, bill.version, { status: 'void', voidedAt: new Date(), voidReason: reason });
      if (bill.purchaseOrderId) await refreshPurchaseOrderStatus(txc, bill.purchaseOrderId);
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'bill.voided', entityType: 'bill', entityId: id, metadata: { reason } });
      await this.emit(txc, PurchaseEvents.billVoided.eventType, after, `bill:${id}:voided`);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<BillFull> {
    const bill = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!bill) throw notFound('Bill');
    return bill;
  }

  /** The bill, or null when it does not exist in this organisation (for references in request bodies). */
  find(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<BillFull | null> {
    return this.repo.find(ctx.db, ctx.organisationId, id);
  }

  list(ctx: ServiceContext, f: BillFilter, sort: Parameters<BillRepository['list']>[3], page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, sort, offsetOf(page), page.pageSize);
  }

  /** Applies (positive) or releases (negative) a vendor payment amount; the bill row is locked first. */
  applyPayment(ctx: TxContext, billId: string, vendorId: string, amount: Decimal): Promise<BillFull> {
    return this.settleWith(ctx, billId, vendorId, amount, 'payment');
  }

  /** Applies (positive) or releases (negative) part of a vendor credit's balance. */
  applyCredit(ctx: TxContext, billId: string, vendorId: string, amount: Decimal): Promise<BillFull> {
    return this.settleWith(ctx, billId, vendorId, amount, 'credit');
  }

  // ---- internals ----------------------------------------------------------------

  private async settleWith(ctx: TxContext, billId: string, vendorId: string, amount: Decimal, source: 'payment' | 'credit'): Promise<BillFull> {
    const bill = await this.locked(ctx, billId);
    if (bill.vendorId !== vendorId) throw businessRule('bill_other_vendor', `Bill ${bill.billNumber} belongs to another vendor.`);
    if (amount.gt(0) && !OPEN.includes(bill.status)) throw businessRule('bill_not_open', `Bill ${bill.billNumber} is ${bill.status} and cannot be settled.`);
    const { paid, balance } = settle({ number: `bill ${bill.billNumber}`, total: money(bill.total), amountPaid: money(bill.amountPaid), balanceDue: money(bill.balanceDue) }, amount);
    const credits = source === 'credit' ? dec(money(bill.creditsApplied)).plus(amount) : dec(money(bill.creditsApplied));
    const status: BillStatus = balance.isZero() ? 'paid' : paid.isZero() ? 'open' : 'partially_paid';
    await this.repo.update(ctx.db, ctx.organisationId, billId, bill.version, { amountPaid: toAmountString(paid), creditsApplied: toAmountString(credits), balanceDue: toAmountString(balance), status });
    const after = await this.get(ctx, billId);
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType: PurchaseEvents.billPaymentApplied.eventType,
      aggregateType: 'bill',
      aggregateId: billId,
      idempotencyKey: `bill:${billId}:settlement:v${String(after.version)}`,
      correlationId: ctx.actor.requestId,
      payload: { billId, billNumber: after.billNumber, vendorId, total: money(after.total), status: after.status, amountApplied: toAmountString(amount), balanceDue: money(after.balanceDue), source },
    });
    return after;
  }

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<BillFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Bill');
    return this.get(ctx, id);
  }

  private async prepare(ctx: TxContext, input: BillCreateInput, billId?: string) {
    const vendor = await vendorService.requireActive(ctx, input.vendorId);
    const purchaseOrderId = await checkPurchaseOrderLinks(ctx, { vendorId: vendor.id, billId, lines: input.lines });
    const billDate = input.billDate ?? todayIst();
    const terms = input.paymentTermDays ?? vendor.paymentTermDays ?? (await settingsService.defaultTermDays(ctx.db, ctx.organisationId));
    const dueDate = input.dueDate ?? addDays(billDate, terms);
    if (dueDate < billDate) throw businessRule('due_before_date', 'The due date cannot be before the bill date.');
    const doc = await computePurchaseDocument(ctx, vendor, input);
    return {
      header: {
        ...doc.header,
        vendorId: vendor.id,
        purchaseOrderId,
        billDate: toDbDate(billDate),
        dueDate: toDbDate(dueDate),
        paymentTermDays: terms,
        orderNumber: input.orderNumber ?? null,
        amountPaid: '0',
        balanceDue: doc.header.total,
        notes: input.notes ?? null,
        warehouseId: await stockService.documentWarehouse(ctx, input.warehouseId),
      },
      lineRows: (organisationId: number) => doc.lineRows(organisationId).map((row, i) => ({ ...row, purchaseOrderLineId: input.lines[i]?.purchaseOrderLineId ?? null })),
    };
  }

  private async post(ctx: TxContext, bill: BillFull): Promise<void> {
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const lines = purchasePostingLines(purchaseAmountsOf(bill, `Bill ${bill.billNumber}`), settings.gstRegistered && !settings.compositionScheme);
    if (!movesMoney(lines)) return; // a zero-value bill has nothing to post
    await postingService.post(ctx, {
      sourceModule: 'purchases',
      sourceType: 'bill',
      sourceId: bill.id,
      sourceNumber: bill.billNumber,
      idempotencyKey: `bill:${bill.id}:post`,
      transactionDate: fromDbDate(bill.billDate),
      description: `Bill ${bill.billNumber} from ${bill.vendor.displayName}${bill.reverseCharge ? ' (reverse charge)' : ''}`,
      reference: bill.orderNumber,
      lines,
    });
  }

  private async emit(ctx: TxContext, eventType: string, bill: BillFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'bill',
      aggregateId: bill.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { billId: bill.id, billNumber: bill.billNumber, vendorId: bill.vendorId, total: money(bill.total), status: bill.status },
    });
  }
}

export const billService = new BillService();
