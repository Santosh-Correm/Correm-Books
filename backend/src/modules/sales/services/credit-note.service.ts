import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { ZERO, dec, toAmountString, type Decimal } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { CreditNoteStatus, PaymentMode } from '../../../generated/tenant/client.js';
import { accountService, postingService } from '../../accounting/index.js';
import { customerService } from '../../customers/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { movesMoney, swapSides } from '../../shared/document-posting.js';
import { planAllocations } from '../../shared/settlement.js';
import { salesAmountsOf } from '../domain/amounts.js';
import { salesPostingLines } from '../domain/posting.js';
import { SalesEvents } from '../events/sales.events.js';
import { CreditNoteRepository, type CreditNoteFilter, type CreditNoteFull } from '../repositories/credit-note.repository.js';
import type { CreditNoteCreateInput, CreditNoteUpdateInput } from '../validators/credit-note.schema.js';
import { invoiceService } from './invoice.service.js';
import { computeSalesDocument } from './sales-document.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';
import { assertGstAllowsDocumentChange } from '../../gst/index.js';
import { stockService } from '../../inventory/index.js';

registerUniqueConstraint('credit_notes_number_key', 'A credit note with this number already exists.', 'creditNoteNumber');

export interface CreditApplicationInput {
  invoiceId: string;
  amount: string;
}

export interface CreditRefundInput {
  refundDate?: string | undefined;
  amount: string;
  mode: PaymentMode;
  paidFromAccountId: string;
  reference?: string | null | undefined;
}

/** Status that follows from the remaining balance of an approved credit note. */
const statusFor = (balance: Decimal): CreditNoteStatus => (balance.isZero() ? 'closed' : 'open');

/**
 * Module 3 — credit notes. Lifecycle: draft → open (approved and posted) →
 * closed (balance fully applied or refunded); an open/closed credit note with
 * no applications or refunds can be voided (posting reversed).
 *
 * Posting at approval is the invoice posting with sides swapped:
 *   Dr income account(s) · Dr Output CGST/SGST/IGST · Cr Accounts Receivable (customer)
 * Applying it to an invoice moves no money (both sides are on the customer's
 * receivable); a refund posts Dr Accounts Receivable / Cr bank or cash.
 */
export class CreditNoteService {
  constructor(private readonly repo = new CreditNoteRepository()) {}

  async create(ctx: ServiceContext, input: CreditNoteCreateInput): Promise<CreditNoteFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input);
      const creditNoteNumber = input.creditNoteNumber ?? (await settingsService.nextNumber(txc, 'credit_note'));
      const note = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, creditNoteNumber, status: 'draft' }, prepared.lineRows(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'credit_note.created', entityType: 'credit_note', entityId: note.id, metadata: { creditNoteNumber, total: money(note.total) } });
      return note;
    });
  }

  async update(ctx: ServiceContext, id: string, input: CreditNoteUpdateInput): Promise<CreditNoteFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition('Credit note', before.status, 'edited (only drafts can be edited)');
      const merged: CreditNoteCreateInput = {
        customerId: input.customerId ?? before.customerId,
        creditNoteDate: input.creditNoteDate ?? fromDbDate(before.creditNoteDate),
        invoiceId: input.invoiceId === undefined ? before.invoiceId : input.invoiceId,
        reason: input.reason === undefined ? before.reason : input.reason,
        placeOfSupply: input.placeOfSupply ?? (input.customerId ? undefined : before.placeOfSupply),
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        warehouseId: input.warehouseId === undefined ? before.warehouseId : input.warehouseId,
        lines:
          input.lines ??
          before.lines.map((l) => ({
            itemId: l.itemId, description: l.description, hsnSac: l.hsnSac, quantity: l.quantity.toString(), unit: l.unit, rate: l.rate.toString(),
            discountType: l.discountType, discountValue: l.discountValue?.toString() ?? null, taxRateId: l.taxRateId, accountId: l.accountId,
          })),
      };
      const prepared = await this.prepare(txc, merged);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, ...(input.creditNoteNumber ? { creditNoteNumber: input.creditNoteNumber } : {}) }), true, 'Credit note');
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'credit_note.updated', entityType: 'credit_note', entityId: id, changes: { total: { from: money(before.total), to: money(after.total) } } });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const note = await this.locked({ ...ctx, db: tx }, id);
      if (note.status !== 'draft') throw invalidTransition('Credit note', note.status, 'deleted (only drafts can be deleted; void it instead)');
      await this.repo.delete(tx, ctx.organisationId, id);
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'credit_note', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'credit_note.deleted', entityType: 'credit_note', entityId: id, metadata: { creditNoteNumber: note.creditNoteNumber } });
    });
  }

  /** Approves a draft and posts it (mirror of an invoice posting) in the same transaction. */
  async approve(ctx: ServiceContext, id: string, version: number): Promise<CreditNoteFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const note = await this.locked(txc, id);
      if (note.status !== 'draft') throw invalidTransition('Credit note', note.status, 'approved');
      await assertGstAllowsDocumentChange(txc, { type: 'credit_note', id, date: note.creditNoteDate, action: 'approve' });
      await customerService.requireActive(txc, note.customerId);
      const lines = swapSides(salesPostingLines(salesAmountsOf(note, `Credit note ${note.creditNoteNumber}`)));
      if (movesMoney(lines)) {
        await postingService.post(txc, {
          sourceModule: 'sales',
          sourceType: 'credit_note',
          sourceId: note.id,
          sourceNumber: note.creditNoteNumber,
          idempotencyKey: `credit_note:${note.id}:post`,
          transactionDate: fromDbDate(note.creditNoteDate),
          description: `Credit note ${note.creditNoteNumber} to ${note.customer.displayName}${note.invoice ? ` (invoice ${note.invoice.invoiceNumber})` : ''}`,
          reference: note.invoice?.invoiceNumber ?? null,
          lines,
        });
      }
      await stockService.documentApproved(txc, 'credit_note', { id, number: note.creditNoteNumber, date: note.creditNoteDate, warehouseId: note.warehouseId, lines: note.lines });
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: statusFor(dec(money(note.balance))), approvedAt: new Date() }), true, 'Credit note');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'credit_note.approved', entityType: 'credit_note', entityId: id, metadata: { creditNoteNumber: note.creditNoteNumber, total: money(note.total) } });
      await this.emit(txc, SalesEvents.creditNoteApproved.eventType, after, `credit_note:${id}:approved`);
      return after;
    });
  }

  /**
   * Applies part of the balance to open invoices of the same customer. The
   * credit note is locked first, then each invoice in id order (deadlock-free,
   * and concurrent applications cannot exceed the balance).
   */
  async apply(ctx: ServiceContext, id: string, applications: CreditApplicationInput[], appliedDate?: string): Promise<CreditNoteFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const note = await this.locked(txc, id);
      if (note.status !== 'open') throw businessRule('credit_note_not_open', `Credit note ${note.creditNoteNumber} is ${note.status}; only open credit notes can be applied.`);
      const date = appliedDate ?? todayIst();
      if (date < fromDbDate(note.creditNoteDate)) throw businessRule('invalid_date', 'A credit note cannot be applied before its own date.');
      const used = dec(money(note.amountApplied)).plus(dec(money(note.amountRefunded)));
      const plan = planAllocations(applications.map((a) => ({ documentId: a.invoiceId, amount: a.amount })), { amount: money(note.total), amountApplied: toAmountString(used) });
      for (const a of plan.ordered) {
        const inv = await invoiceService.applyCredit(txc, a.documentId, note.customerId, a.amount);
        if (date < fromDbDate(inv.invoiceDate)) throw businessRule('invalid_date', `Invoice ${inv.invoiceNumber} is dated after ${date}; apply the credit on or after the invoice date.`);
        await this.repo.addApplication(tx, { organisationId: ctx.organisationId, creditNoteId: id, invoiceId: a.documentId, appliedDate: toDbDate(date), amount: toAmountString(a.amount) });
      }
      const applied = dec(money(note.amountApplied)).plus(plan.total);
      await this.saveAmounts(txc, note, applied, dec(money(note.amountRefunded)));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'credit_note.applied', entityType: 'credit_note', entityId: id, metadata: { appliedDate: date, applications } });
      await this.emit(txc, SalesEvents.creditNoteApplied.eventType, after, `credit_note:${id}:applied:v${String(after.version)}`);
      return after;
    });
  }

  /** Removes one application: the invoice is due again and the credit note's balance is restored. */
  async removeApplication(ctx: ServiceContext, id: string, applicationId: string): Promise<CreditNoteFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const note = await this.locked(txc, id);
      const app = note.applications.find((a) => a.id === applicationId);
      if (!app) throw notFound('Credit note application');
      const amount = dec(money(app.amount));
      await invoiceService.applyCredit(txc, app.invoiceId, note.customerId, amount.negated());
      await this.repo.deleteApplication(tx, ctx.organisationId, applicationId);
      await this.saveAmounts(txc, note, dec(money(note.amountApplied)).minus(amount), dec(money(note.amountRefunded)));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'credit_note.application_removed', entityType: 'credit_note', entityId: id, metadata: { invoiceId: app.invoiceId, amount: money(app.amount) } });
      await this.emit(txc, SalesEvents.creditNoteApplied.eventType, after, `credit_note:${id}:applied:v${String(after.version)}`);
      return after;
    });
  }

  /** Records a refund inside the caller's transaction (used with HTTP idempotency). */
  async refundIn(txc: TxContext, id: string, input: CreditRefundInput): Promise<CreditNoteFull> {
    const note = await this.locked(txc, id);
    if (note.status !== 'open') throw businessRule('credit_note_not_open', `Credit note ${note.creditNoteNumber} is ${note.status}; only open credit notes can be refunded.`);
    const amount = dec(input.amount);
    if (amount.gt(dec(money(note.balance)))) throw businessRule('over_allocation', `Only ${money(note.balance)} of this credit note is available.`, { balance: money(note.balance) });
    const refundDate = input.refundDate ?? todayIst();
    if (refundDate < fromDbDate(note.creditNoteDate)) throw businessRule('invalid_date', 'A refund cannot be dated before the credit note.');
    await accountService.requireUsable(txc.db, txc.organisationId, input.paidFromAccountId, 'payment', 'Paid from');
    const refund = await this.repo.createRefund(txc.db, {
      organisationId: txc.organisationId,
      creditNoteId: id,
      refundDate: toDbDate(refundDate),
      amount: input.amount,
      mode: input.mode,
      paidFromAccountId: input.paidFromAccountId,
      reference: input.reference ?? null,
    });
    await postingService.post(txc, {
      sourceModule: 'sales',
      sourceType: 'credit_note_refund',
      sourceId: refund.id,
      sourceNumber: note.creditNoteNumber,
      idempotencyKey: `credit_note_refund:${refund.id}:post`,
      transactionDate: refundDate,
      description: `Refund of credit note ${note.creditNoteNumber} to ${note.customer.displayName}`,
      reference: input.reference ?? null,
      lines: [
        { systemKey: 'accounts_receivable', debit: input.amount, customerId: note.customerId, description: `Refund of credit note ${note.creditNoteNumber}` },
        { accountId: input.paidFromAccountId, credit: input.amount },
      ],
    });
    await this.saveAmounts(txc, note, dec(money(note.amountApplied)), dec(money(note.amountRefunded)).plus(amount));
    const after = await this.get(txc, id);
    await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'credit_note.refunded', entityType: 'credit_note', entityId: id, metadata: { refundId: refund.id, amount: input.amount, refundDate } });
    await this.emit(txc, SalesEvents.creditNoteRefunded.eventType, after, `credit_note_refund:${refund.id}:recorded`);
    return after;
  }

  /** Voids a refund: its posting is reversed on the refund date and the balance restored. */
  async voidRefund(ctx: ServiceContext, id: string, refundId: string, reason: string): Promise<CreditNoteFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const note = await this.locked(txc, id);
      const refund = note.refunds.find((r) => r.id === refundId);
      if (!refund) throw notFound('Refund');
      if (refund.status === 'void') throw invalidTransition('Refund', 'void', 'void');
      const posting = await postingService.activePostingFor(txc, 'credit_note_refund', refundId);
      if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(refund.refundDate), reason: `Refund of ${note.creditNoteNumber} voided: ${reason}`, idempotencyKey: `credit_note_refund:${refundId}:void` });
      await this.repo.updateRefund(tx, ctx.organisationId, refundId, { status: 'void', voidedAt: new Date(), voidReason: reason });
      await this.saveAmounts(txc, note, dec(money(note.amountApplied)), dec(money(note.amountRefunded)).minus(dec(money(refund.amount))));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'credit_note.refund_voided', entityType: 'credit_note', entityId: id, metadata: { refundId, reason } });
      return after;
    });
  }

  /** Voids a credit note that has no applications or refunds; the posting is reversed on its date. */
  async void(ctx: ServiceContext, id: string, reason: string): Promise<CreditNoteFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const note = await this.locked(txc, id);
      if (note.status !== 'open' && note.status !== 'closed') throw invalidTransition('Credit note', note.status, 'void');
      if (!dec(money(note.amountApplied)).isZero() || !dec(money(note.amountRefunded)).isZero()) {
        throw businessRule('credit_note_in_use', 'Remove the applications and void the refunds of this credit note first.');
      }
      await assertGstAllowsDocumentChange(txc, { type: 'credit_note', id, date: note.creditNoteDate, action: 'void' });
      const posting = await postingService.activePostingFor(txc, 'credit_note', id);
      if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(note.creditNoteDate), reason: `Credit note ${note.creditNoteNumber} voided: ${reason}`, idempotencyKey: `credit_note:${id}:void` });
      await stockService.documentVoided(txc, 'credit_note', id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, note.version, { status: 'void', voidedAt: new Date(), voidReason: reason }), true, 'Credit note');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'credit_note.voided', entityType: 'credit_note', entityId: id, metadata: { reason } });
      await this.emit(txc, SalesEvents.creditNoteVoided.eventType, after, `credit_note:${id}:voided`);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<CreditNoteFull> {
    const note = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!note) throw notFound('Credit note');
    return note;
  }

  list(ctx: ServiceContext, f: CreditNoteFilter, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<CreditNoteFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Credit note');
    return this.get(ctx, id);
  }

  /** Writes applied/refunded totals and the resulting balance and status (row already locked). */
  private async saveAmounts(ctx: TxContext, note: CreditNoteFull, applied: Decimal, refunded: Decimal): Promise<void> {
    const balance = dec(money(note.total)).minus(applied).minus(refunded);
    if (balance.lt(ZERO) || applied.lt(ZERO) || refunded.lt(ZERO)) throw new Error(`credit note ${note.creditNoteNumber} amounts out of range`);
    assertVersionedUpdate(
      await this.repo.update(ctx.db, ctx.organisationId, note.id, note.version, { amountApplied: toAmountString(applied), amountRefunded: toAmountString(refunded), balance: toAmountString(balance), status: statusFor(balance) }),
      true,
      'Credit note',
    );
  }

  /** Validates the customer and the referenced invoice, and computes header and lines on the server. */
  private async prepare(ctx: TxContext, input: CreditNoteCreateInput) {
    const customer = await customerService.requireActive(ctx, input.customerId);
    const creditNoteDate = input.creditNoteDate ?? todayIst();
    let invoiceId: string | null = null;
    if (input.invoiceId) {
      const inv = await invoiceService.find(ctx, input.invoiceId);
      if (!inv || inv.status === 'draft' || inv.status === 'void') throw businessRule('invoice_unknown', 'The referenced invoice does not exist or is not approved.');
      if (inv.customerId !== customer.id) throw businessRule('invoice_other_customer', `Invoice ${inv.invoiceNumber} belongs to another customer.`);
      if (creditNoteDate < fromDbDate(inv.invoiceDate)) throw businessRule('invalid_date', 'A credit note cannot be dated before the invoice it corrects.');
      invoiceId = inv.id;
    }
    const doc = await computeSalesDocument(ctx, customer, input);
    return {
      header: {
        ...doc.header,
        customerId: customer.id,
        creditNoteDate: toDbDate(creditNoteDate),
        invoiceId,
        reason: input.reason ?? null,
        balance: doc.header.total,
        notes: input.notes ?? null,
        warehouseId: await stockService.documentWarehouse(ctx, input.warehouseId),
      },
      lineRows: doc.lineRows,
    };
  }

  private async emit(ctx: TxContext, eventType: string, note: CreditNoteFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'credit_note',
      aggregateId: note.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { creditNoteId: note.id, creditNoteNumber: note.creditNoteNumber, customerId: note.customerId, total: money(note.total), balance: money(note.balance), status: note.status },
    });
  }
}

export const creditNoteService = new CreditNoteService();
