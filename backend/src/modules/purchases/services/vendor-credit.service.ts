import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { ZERO, dec, toAmountString, type Decimal } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { PaymentMode, VendorCreditStatus } from '../../../generated/tenant/client.js';
import { accountService, postingService } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { movesMoney, swapSides } from '../../shared/document-posting.js';
import { planAllocations } from '../../shared/settlement.js';
import { vendorService } from '../../vendors/index.js';
import { purchaseAmountsOf } from '../domain/amounts.js';
import { purchasePostingLines } from '../domain/posting.js';
import { PurchaseEvents } from '../events/purchases.events.js';
import { VendorCreditRepository, type VendorCreditFilter, type VendorCreditFull } from '../repositories/vendor-credit.repository.js';
import type { VendorCreditCreateInput, VendorCreditUpdateInput } from '../validators/vendor-credit.schema.js';
import { billService } from './bill.service.js';
import { computePurchaseDocument } from './purchase-document.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';
import { stockService } from '../../inventory/index.js';

registerUniqueConstraint('vendor_credits_number_key', 'A vendor credit with this number already exists.', 'vendorCreditNumber');

export interface VendorCreditApplicationInput {
  billId: string;
  amount: string;
}

export interface VendorCreditRefundInput {
  refundDate?: string | undefined;
  amount: string;
  mode: PaymentMode;
  depositAccountId: string;
  reference?: string | null | undefined;
}

const statusFor = (balance: Decimal): VendorCreditStatus => (balance.isZero() ? 'closed' : 'open');

/**
 * Module 4 — vendor credits (the vendor's credit note; our debit note).
 * Lifecycle: draft → open (approved and posted) → closed (fully applied or
 * refunded); one without applications or refunds can be voided.
 *
 * Posting at approval is the bill posting with sides swapped:
 *   Dr Accounts Payable (vendor) · Cr expense/asset · Cr Input GST (when claimable)
 *   · Dr GST Payable under reverse charge (reverse-charge credits)
 * Applying it to a bill moves no money; a refund received posts
 * Dr bank or cash / Cr Accounts Payable.
 */
export class VendorCreditService {
  constructor(private readonly repo = new VendorCreditRepository()) {}

  async create(ctx: ServiceContext, input: VendorCreditCreateInput): Promise<VendorCreditFull> {
    return inTransaction(ctx.db, (tx) => this.createIn({ ...ctx, db: tx }, input));
  }

  /** Creates a draft inside the caller's transaction (vendor credit made from a purchase return). */
  async createIn(txc: TxContext, input: VendorCreditCreateInput, auditMetadata: Record<string, unknown> = {}): Promise<VendorCreditFull> {
    const prepared = await this.prepare(txc, input);
    const vendorCreditNumber = input.vendorCreditNumber ?? (await settingsService.nextNumber(txc, 'vendor_credit'));
    const vc = await this.repo.create(txc.db, { ...prepared.header, organisationId: txc.organisationId, vendorCreditNumber, status: 'draft' }, prepared.lineRows(txc.organisationId));
    await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'vendor_credit.created', entityType: 'vendor_credit', entityId: vc.id, metadata: { vendorCreditNumber, total: money(vc.total), ...auditMetadata } });
    return vc;
  }

  async update(ctx: ServiceContext, id: string, input: VendorCreditUpdateInput): Promise<VendorCreditFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition('Vendor credit', before.status, 'edited (only drafts can be edited)');
      const merged: VendorCreditCreateInput = {
        vendorId: input.vendorId ?? before.vendorId,
        vendorCreditDate: input.vendorCreditDate ?? fromDbDate(before.vendorCreditDate),
        vendorReference: input.vendorReference === undefined ? before.vendorReference : input.vendorReference,
        billId: input.billId === undefined ? before.billId : input.billId,
        reason: input.reason === undefined ? before.reason : input.reason,
        sourceOfSupply: input.sourceOfSupply ?? (input.vendorId ? undefined : before.sourceOfSupply),
        reverseCharge: input.reverseCharge ?? before.reverseCharge,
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
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, ...(input.vendorCreditNumber ? { vendorCreditNumber: input.vendorCreditNumber } : {}) }), true, 'Vendor credit');
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor_credit.updated', entityType: 'vendor_credit', entityId: id, changes: { total: { from: money(before.total), to: money(after.total) } } });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const vc = await this.locked({ ...ctx, db: tx }, id);
      if (vc.status !== 'draft') throw invalidTransition('Vendor credit', vc.status, 'deleted (only drafts can be deleted; void it instead)');
      await this.repo.delete(tx, ctx.organisationId, id);
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'vendor_credit', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor_credit.deleted', entityType: 'vendor_credit', entityId: id, metadata: { vendorCreditNumber: vc.vendorCreditNumber } });
    });
  }

  async approve(ctx: ServiceContext, id: string, version: number): Promise<VendorCreditFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const vc = await this.locked(txc, id);
      if (vc.status !== 'draft') throw invalidTransition('Vendor credit', vc.status, 'approved');
      await vendorService.requireActive(txc, vc.vendorId);
      const settings = await settingsService.get(tx, ctx.organisationId);
      const lines = swapSides(purchasePostingLines(purchaseAmountsOf(vc, `Vendor credit ${vc.vendorCreditNumber}`), settings.gstRegistered && !settings.compositionScheme));
      if (movesMoney(lines)) {
        await postingService.post(txc, {
          sourceModule: 'purchases',
          sourceType: 'vendor_credit',
          sourceId: vc.id,
          sourceNumber: vc.vendorCreditNumber,
          idempotencyKey: `vendor_credit:${vc.id}:post`,
          transactionDate: fromDbDate(vc.vendorCreditDate),
          description: `Vendor credit ${vc.vendorCreditNumber} from ${vc.vendor.displayName}${vc.bill ? ` (bill ${vc.bill.billNumber})` : ''}${vc.reverseCharge ? ' (reverse charge)' : ''}`,
          reference: vc.vendorReference,
          lines,
        });
      }
      await stockService.documentApproved(txc, 'vendor_credit', { id, number: vc.vendorCreditNumber, date: vc.vendorCreditDate, warehouseId: vc.warehouseId, lines: vc.lines });
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: statusFor(dec(money(vc.balance))), approvedAt: new Date() }), true, 'Vendor credit');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor_credit.approved', entityType: 'vendor_credit', entityId: id, metadata: { vendorCreditNumber: vc.vendorCreditNumber, total: money(vc.total) } });
      await this.emit(txc, PurchaseEvents.vendorCreditApproved.eventType, after, `vendor_credit:${id}:approved`);
      return after;
    });
  }

  /** Applies part of the balance to open bills of the same vendor (vendor credit locked first, then bills in id order). */
  async apply(ctx: ServiceContext, id: string, applications: VendorCreditApplicationInput[], appliedDate?: string): Promise<VendorCreditFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const vc = await this.locked(txc, id);
      if (vc.status !== 'open') throw businessRule('vendor_credit_not_open', `Vendor credit ${vc.vendorCreditNumber} is ${vc.status}; only open vendor credits can be applied.`);
      const date = appliedDate ?? todayIst();
      if (date < fromDbDate(vc.vendorCreditDate)) throw businessRule('invalid_date', 'A vendor credit cannot be applied before its own date.');
      const used = dec(money(vc.amountApplied)).plus(dec(money(vc.amountRefunded)));
      const plan = planAllocations(applications.map((a) => ({ documentId: a.billId, amount: a.amount })), { amount: money(vc.total), amountApplied: toAmountString(used) });
      for (const a of plan.ordered) {
        const bill = await billService.applyCredit(txc, a.documentId, vc.vendorId, a.amount);
        if (date < fromDbDate(bill.billDate)) throw businessRule('invalid_date', `Bill ${bill.billNumber} is dated after ${date}; apply the credit on or after the bill date.`);
        await this.repo.addApplication(tx, { organisationId: ctx.organisationId, vendorCreditId: id, billId: a.documentId, appliedDate: toDbDate(date), amount: toAmountString(a.amount) });
      }
      await this.saveAmounts(txc, vc, dec(money(vc.amountApplied)).plus(plan.total), dec(money(vc.amountRefunded)));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor_credit.applied', entityType: 'vendor_credit', entityId: id, metadata: { appliedDate: date, applications } });
      await this.emit(txc, PurchaseEvents.vendorCreditApplied.eventType, after, `vendor_credit:${id}:applied:v${String(after.version)}`);
      return after;
    });
  }

  async removeApplication(ctx: ServiceContext, id: string, applicationId: string): Promise<VendorCreditFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const vc = await this.locked(txc, id);
      const app = vc.applications.find((a) => a.id === applicationId);
      if (!app) throw notFound('Vendor credit application');
      const amount = dec(money(app.amount));
      await billService.applyCredit(txc, app.billId, vc.vendorId, amount.negated());
      await this.repo.deleteApplication(tx, ctx.organisationId, applicationId);
      await this.saveAmounts(txc, vc, dec(money(vc.amountApplied)).minus(amount), dec(money(vc.amountRefunded)));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor_credit.application_removed', entityType: 'vendor_credit', entityId: id, metadata: { billId: app.billId, amount: money(app.amount) } });
      await this.emit(txc, PurchaseEvents.vendorCreditApplied.eventType, after, `vendor_credit:${id}:applied:v${String(after.version)}`);
      return after;
    });
  }

  /** Records money received back from the vendor inside the caller's transaction (HTTP idempotency). */
  async refundIn(txc: TxContext, id: string, input: VendorCreditRefundInput): Promise<VendorCreditFull> {
    const vc = await this.locked(txc, id);
    if (vc.status !== 'open') throw businessRule('vendor_credit_not_open', `Vendor credit ${vc.vendorCreditNumber} is ${vc.status}; only open vendor credits can be refunded.`);
    const amount = dec(input.amount);
    if (amount.gt(dec(money(vc.balance)))) throw businessRule('over_allocation', `Only ${money(vc.balance)} of this vendor credit is available.`, { balance: money(vc.balance) });
    const refundDate = input.refundDate ?? todayIst();
    if (refundDate < fromDbDate(vc.vendorCreditDate)) throw businessRule('invalid_date', 'A refund cannot be dated before the vendor credit.');
    await accountService.requireUsable(txc.db, txc.organisationId, input.depositAccountId, 'payment', 'Deposit account');
    const refund = await this.repo.createRefund(txc.db, {
      organisationId: txc.organisationId,
      vendorCreditId: id,
      refundDate: toDbDate(refundDate),
      amount: input.amount,
      mode: input.mode,
      depositAccountId: input.depositAccountId,
      reference: input.reference ?? null,
    });
    await postingService.post(txc, {
      sourceModule: 'purchases',
      sourceType: 'vendor_credit_refund',
      sourceId: refund.id,
      sourceNumber: vc.vendorCreditNumber,
      idempotencyKey: `vendor_credit_refund:${refund.id}:post`,
      transactionDate: refundDate,
      description: `Refund received for vendor credit ${vc.vendorCreditNumber} from ${vc.vendor.displayName}`,
      reference: input.reference ?? null,
      lines: [
        { accountId: input.depositAccountId, debit: input.amount },
        { systemKey: 'accounts_payable', credit: input.amount, vendorId: vc.vendorId, description: `Refund of vendor credit ${vc.vendorCreditNumber}` },
      ],
    });
    await this.saveAmounts(txc, vc, dec(money(vc.amountApplied)), dec(money(vc.amountRefunded)).plus(amount));
    const after = await this.get(txc, id);
    await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'vendor_credit.refunded', entityType: 'vendor_credit', entityId: id, metadata: { refundId: refund.id, amount: input.amount, refundDate } });
    await this.emit(txc, PurchaseEvents.vendorCreditRefunded.eventType, after, `vendor_credit_refund:${refund.id}:recorded`);
    return after;
  }

  async voidRefund(ctx: ServiceContext, id: string, refundId: string, reason: string): Promise<VendorCreditFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const vc = await this.locked(txc, id);
      const refund = vc.refunds.find((r) => r.id === refundId);
      if (!refund) throw notFound('Refund');
      if (refund.status === 'void') throw invalidTransition('Refund', 'void', 'void');
      const posting = await postingService.activePostingFor(txc, 'vendor_credit_refund', refundId);
      if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(refund.refundDate), reason: `Refund of ${vc.vendorCreditNumber} voided: ${reason}`, idempotencyKey: `vendor_credit_refund:${refundId}:void` });
      await this.repo.updateRefund(tx, ctx.organisationId, refundId, { status: 'void', voidedAt: new Date(), voidReason: reason });
      await this.saveAmounts(txc, vc, dec(money(vc.amountApplied)), dec(money(vc.amountRefunded)).minus(dec(money(refund.amount))));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor_credit.refund_voided', entityType: 'vendor_credit', entityId: id, metadata: { refundId, reason } });
      return after;
    });
  }

  async void(ctx: ServiceContext, id: string, reason: string): Promise<VendorCreditFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const vc = await this.locked(txc, id);
      if (vc.status !== 'open' && vc.status !== 'closed') throw invalidTransition('Vendor credit', vc.status, 'void');
      if (!dec(money(vc.amountApplied)).isZero() || !dec(money(vc.amountRefunded)).isZero()) {
        throw businessRule('vendor_credit_in_use', 'Remove the applications and void the refunds of this vendor credit first.');
      }
      const posting = await postingService.activePostingFor(txc, 'vendor_credit', id);
      if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(vc.vendorCreditDate), reason: `Vendor credit ${vc.vendorCreditNumber} voided: ${reason}`, idempotencyKey: `vendor_credit:${id}:void` });
      await stockService.documentVoided(txc, 'vendor_credit', id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, vc.version, { status: 'void', voidedAt: new Date(), voidReason: reason }), true, 'Vendor credit');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor_credit.voided', entityType: 'vendor_credit', entityId: id, metadata: { reason } });
      await this.emit(txc, PurchaseEvents.vendorCreditVoided.eventType, after, `vendor_credit:${id}:voided`);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<VendorCreditFull> {
    const vc = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!vc) throw notFound('Vendor credit');
    return vc;
  }

  list(ctx: ServiceContext, f: VendorCreditFilter, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<VendorCreditFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Vendor credit');
    return this.get(ctx, id);
  }

  private async saveAmounts(ctx: TxContext, vc: VendorCreditFull, applied: Decimal, refunded: Decimal): Promise<void> {
    const balance = dec(money(vc.total)).minus(applied).minus(refunded);
    if (balance.lt(ZERO) || applied.lt(ZERO) || refunded.lt(ZERO)) throw new Error(`vendor credit ${vc.vendorCreditNumber} amounts out of range`);
    assertVersionedUpdate(
      await this.repo.update(ctx.db, ctx.organisationId, vc.id, vc.version, { amountApplied: toAmountString(applied), amountRefunded: toAmountString(refunded), balance: toAmountString(balance), status: statusFor(balance) }),
      true,
      'Vendor credit',
    );
  }

  private async prepare(ctx: TxContext, input: VendorCreditCreateInput) {
    const vendor = await vendorService.requireActive(ctx, input.vendorId);
    const vendorCreditDate = input.vendorCreditDate ?? todayIst();
    let billId: string | null = null;
    if (input.billId) {
      const bill = await billService.find(ctx, input.billId);
      if (!bill || bill.status === 'draft' || bill.status === 'void') throw businessRule('bill_unknown', 'The referenced bill does not exist or is not approved.');
      if (bill.vendorId !== vendor.id) throw businessRule('bill_other_vendor', `Bill ${bill.billNumber} belongs to another vendor.`);
      if (vendorCreditDate < fromDbDate(bill.billDate)) throw businessRule('invalid_date', 'A vendor credit cannot be dated before the bill it corrects.');
      billId = bill.id;
    }
    const doc = await computePurchaseDocument(ctx, vendor, input);
    return {
      header: {
        ...doc.header,
        vendorId: vendor.id,
        vendorCreditDate: toDbDate(vendorCreditDate),
        vendorReference: input.vendorReference ?? null,
        billId,
        reason: input.reason ?? null,
        balance: doc.header.total,
        notes: input.notes ?? null,
        warehouseId: await stockService.documentWarehouse(ctx, input.warehouseId),
      },
      lineRows: doc.lineRows,
    };
  }

  private async emit(ctx: TxContext, eventType: string, vc: VendorCreditFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'vendor_credit',
      aggregateId: vc.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { vendorCreditId: vc.id, vendorCreditNumber: vc.vendorCreditNumber, vendorId: vc.vendorId, total: money(vc.total), balance: money(vc.balance), status: vc.status },
    });
  }
}

export const vendorCreditService = new VendorCreditService();
