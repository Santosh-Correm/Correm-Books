import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import type { ServiceContext, TxContext } from '../../../common/http/context.js';
import { dec, toAmountString } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { PaymentMode } from '../../../generated/tenant/client.js';
import { accountService, postingService } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { planAllocations } from '../../shared/settlement.js';
import { vendorService } from '../../vendors/index.js';
import { PurchaseEvents } from '../events/purchases.events.js';
import { VendorPaymentRepository, type VendorPaymentFull } from '../repositories/vendor-payment.repository.js';
import { billService } from './bill.service.js';

registerUniqueConstraint('vendor_payments_number_key', 'A vendor payment with this number already exists.', 'paymentNumber');

export interface VendorAllocationInput {
  billId: string;
  amount: string;
}

export interface VendorPaymentInput {
  vendorId: string;
  paymentDate?: string | undefined;
  amount: string;
  mode: PaymentMode;
  paidThroughAccountId: string;
  reference?: string | null | undefined;
  notes?: string | null | undefined;
  allocations?: VendorAllocationInput[] | undefined;
}

/**
 * Module 4 — payments made. Posting: Dr Accounts Payable (vendor) / Cr the
 * bank, cash or card account paid from. Allocations settle bills; any unused
 * amount is an advance to the vendor (a debit balance on the payable).
 * This records a payment made outside CORREM BOOKS — no money is moved.
 */
export class VendorPaymentService {
  constructor(private readonly repo = new VendorPaymentRepository()) {}

  record(ctx: ServiceContext, input: VendorPaymentInput): Promise<VendorPaymentFull> {
    return inTransaction(ctx.db, (tx) => this.recordIn({ ...ctx, db: tx }, input));
  }

  async recordIn(txc: TxContext, input: VendorPaymentInput): Promise<VendorPaymentFull> {
    const vendor = await vendorService.get(txc, input.vendorId);
    await accountService.requireUsable(txc.db, txc.organisationId, input.paidThroughAccountId, 'payment', 'Paid-through account');
    const paymentDate = input.paymentDate ?? todayIst();
    const paymentNumber = await settingsService.nextNumber(txc, 'vendor_payment');
    const payment = await this.repo.create(txc.db, {
      organisationId: txc.organisationId,
      paymentNumber,
      vendorId: vendor.id,
      paymentDate: toDbDate(paymentDate),
      amount: input.amount,
      mode: input.mode,
      paidThroughAccountId: input.paidThroughAccountId,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
    });
    await postingService.post(txc, {
      sourceModule: 'purchases',
      sourceType: 'vendor_payment',
      sourceId: payment.id,
      sourceNumber: paymentNumber,
      idempotencyKey: `vendor_payment:${payment.id}:post`,
      transactionDate: paymentDate,
      description: `Payment ${paymentNumber} to ${vendor.displayName}`,
      reference: input.reference ?? null,
      lines: [
        { systemKey: 'accounts_payable', debit: input.amount, vendorId: vendor.id },
        { accountId: input.paidThroughAccountId, credit: input.amount },
      ],
    });
    if (input.allocations && input.allocations.length > 0) await this.allocateIn(txc, payment.id, input.allocations);
    const after = await this.get(txc, payment.id);
    await auditService.record(txc.db, txc.organisationId, txc.actor, {
      action: 'vendor_payment.recorded',
      entityType: 'vendor_payment',
      entityId: payment.id,
      metadata: { paymentNumber, amount: input.amount, allocations: input.allocations ?? [] },
    });
    await this.emit(txc, PurchaseEvents.paymentRecorded.eventType, after, `vendor_payment:${payment.id}:recorded`);
    return after;
  }

  async allocate(ctx: ServiceContext, paymentId: string, allocations: VendorAllocationInput[]): Promise<VendorPaymentFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      await this.allocateIn(txc, paymentId, allocations);
      const after = await this.get(txc, paymentId);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'vendor_payment.allocated', entityType: 'vendor_payment', entityId: paymentId, metadata: { allocations } });
      return after;
    });
  }

  async void(ctx: ServiceContext, paymentId: string, reason: string): Promise<VendorPaymentFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const payment = await this.locked(txc, paymentId);
      if (payment.status === 'void') throw invalidTransition('Vendor payment', 'void', 'void');
      const ordered = [...payment.allocations].sort((a, b) => a.billId.localeCompare(b.billId));
      for (const a of ordered) await billService.applyPayment(txc, a.billId, payment.vendorId, dec(money(a.amount)).negated());
      await this.repo.deleteAllocations(tx, ctx.organisationId, paymentId);
      const posting = await postingService.activePostingFor(txc, 'vendor_payment', paymentId);
      if (posting) {
        await postingService.reverse(txc, posting.id, { date: fromDbDate(payment.paymentDate), reason: `Payment ${payment.paymentNumber} voided: ${reason}`, idempotencyKey: `vendor_payment:${paymentId}:void` });
      }
      await this.repo.update(tx, ctx.organisationId, paymentId, { status: 'void', amountApplied: '0', voidedAt: new Date(), voidReason: reason });
      const after = await this.get(txc, paymentId);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'vendor_payment.voided',
        entityType: 'vendor_payment',
        entityId: paymentId,
        metadata: { reason, releasedAllocations: payment.allocations.map((a) => ({ billId: a.billId, amount: money(a.amount) })) },
      });
      await this.emit(txc, PurchaseEvents.paymentVoided.eventType, after, `vendor_payment:${paymentId}:voided`);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<VendorPaymentFull> {
    const p = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!p) throw notFound('Vendor payment');
    return p;
  }

  list(ctx: ServiceContext, f: Parameters<VendorPaymentRepository['list']>[2], page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<VendorPaymentFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Vendor payment');
    return this.get(ctx, id);
  }

  private async allocateIn(ctx: TxContext, paymentId: string, allocations: VendorAllocationInput[]): Promise<void> {
    const payment = await this.locked(ctx, paymentId);
    if (payment.status !== 'recorded') throw businessRule('payment_void', 'A voided payment cannot be allocated.');
    const plan = planAllocations(
      allocations.map((a) => ({ documentId: a.billId, amount: a.amount })),
      { amount: money(payment.amount), amountApplied: money(payment.amountApplied) },
    );
    for (const a of plan.ordered) {
      await billService.applyPayment(ctx, a.documentId, payment.vendorId, a.amount);
      await this.repo.addAllocation(ctx.db, ctx.organisationId, paymentId, a.documentId, toAmountString(a.amount));
    }
    await this.repo.update(ctx.db, ctx.organisationId, paymentId, { amountApplied: toAmountString(dec(money(payment.amountApplied)).plus(plan.total)) });
  }

  private async emit(ctx: TxContext, eventType: string, p: VendorPaymentFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'vendor_payment',
      aggregateId: p.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { paymentId: p.id, paymentNumber: p.paymentNumber, vendorId: p.vendorId, amount: money(p.amount), amountApplied: money(p.amountApplied) },
    });
  }
}

export const vendorPaymentService = new VendorPaymentService();
