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
import { customerService } from '../../customers/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { planAllocations } from '../../shared/settlement.js';
import { SalesEvents } from '../events/sales.events.js';
import { CustomerPaymentRepository, type PaymentFull } from '../repositories/payment.repository.js';
import { invoiceService } from './invoice.service.js';

registerUniqueConstraint('customer_payments_number_key', 'A payment with this number already exists.', 'paymentNumber');

export interface AllocationInput {
  invoiceId: string;
  amount: string;
}

export interface PaymentInput {
  customerId: string;
  paymentDate?: string | undefined;
  amount: string;
  mode: PaymentMode;
  depositAccountId?: string | undefined;
  reference?: string | null | undefined;
  notes?: string | null | undefined;
  allocations?: AllocationInput[] | undefined;
}

/**
 * Module 3 — payments received. Posting: Dr deposit account / Cr Accounts
 * Receivable (customer) for the full amount. Allocations then settle invoices;
 * any unallocated amount stays as the customer's credit (an advance), visible
 * as a negative receivable, and can be allocated later.
 */
export class CustomerPaymentService {
  constructor(private readonly repo = new CustomerPaymentRepository()) {}

  record(ctx: ServiceContext, input: PaymentInput): Promise<PaymentFull> {
    return inTransaction(ctx.db, (tx) => this.recordIn({ ...ctx, db: tx }, input));
  }

  /** Records a payment inside the caller's transaction (used with HTTP idempotency). */
  async recordIn(txc: TxContext, input: PaymentInput): Promise<PaymentFull> {
    const ctx = txc;
    const tx = txc.db;
    const customer = await customerService.get(txc, input.customerId);
    const depositAccountId = input.depositAccountId ?? (await accountService.bySystemKey(tx, ctx.organisationId, 'undeposited_funds')).id;
    await accountService.requireUsable(tx, ctx.organisationId, depositAccountId, 'payment', 'Deposit account');
    const paymentDate = input.paymentDate ?? todayIst();
    const paymentNumber = await settingsService.nextNumber(txc, 'customer_payment');
    const payment = await this.repo.create(tx, {
      organisationId: ctx.organisationId,
      paymentNumber,
      customerId: customer.id,
      paymentDate: toDbDate(paymentDate),
      amount: input.amount,
      mode: input.mode,
      depositAccountId,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
    });
    await postingService.post(txc, {
      sourceModule: 'sales',
      sourceType: 'customer_payment',
      sourceId: payment.id,
      sourceNumber: paymentNumber,
      idempotencyKey: `customer_payment:${payment.id}:post`,
      transactionDate: paymentDate,
      description: `Payment ${paymentNumber} from ${customer.displayName}`,
      reference: input.reference ?? null,
      lines: [
        { accountId: depositAccountId, debit: input.amount },
        { systemKey: 'accounts_receivable', credit: input.amount, customerId: customer.id },
      ],
    });
    if (input.allocations && input.allocations.length > 0) await this.allocateIn(txc, payment.id, input.allocations);
    const after = await this.get(txc, payment.id);
    await auditService.record(tx, ctx.organisationId, ctx.actor, {
      action: 'customer_payment.recorded',
      entityType: 'customer_payment',
      entityId: payment.id,
      metadata: { paymentNumber, amount: input.amount, allocations: input.allocations ?? [] },
    });
    await this.emit(txc, SalesEvents.paymentRecorded.eventType, after, `customer_payment:${payment.id}:recorded`);
    return after;
  }

  /** Applies unused payment amount to open invoices of the same customer. */
  async allocate(ctx: ServiceContext, paymentId: string, allocations: AllocationInput[]): Promise<PaymentFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      await this.allocateIn(txc, paymentId, allocations);
      const after = await this.get(txc, paymentId);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'customer_payment.allocated', entityType: 'customer_payment', entityId: paymentId, metadata: { allocations } });
      return after;
    });
  }

  /**
   * Voids a payment: removes its allocations (invoices become due again) and
   * reverses its posting on the payment date.
   */
  async void(ctx: ServiceContext, paymentId: string, reason: string): Promise<PaymentFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const payment = await this.locked(txc, paymentId);
      if (payment.status === 'void') throw invalidTransition('Payment', 'void', 'void');
      const ordered = [...payment.allocations].sort((a, b) => a.invoiceId.localeCompare(b.invoiceId));
      for (const a of ordered) await invoiceService.applyPayment(txc, a.invoiceId, payment.customerId, dec(money(a.amount)).negated());
      await this.repo.deleteAllocations(tx, ctx.organisationId, paymentId);
      const posting = await postingService.activePostingFor(txc, 'customer_payment', paymentId);
      if (posting) {
        await postingService.reverse(txc, posting.id, { date: fromDbDate(payment.paymentDate), reason: `Payment ${payment.paymentNumber} voided: ${reason}`, idempotencyKey: `customer_payment:${paymentId}:void` });
      }
      await this.repo.update(tx, ctx.organisationId, paymentId, { status: 'void', amountApplied: '0', voidedAt: new Date(), voidReason: reason });
      const after = await this.get(txc, paymentId);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'customer_payment.voided',
        entityType: 'customer_payment',
        entityId: paymentId,
        metadata: { reason, releasedAllocations: payment.allocations.map((a) => ({ invoiceId: a.invoiceId, amount: money(a.amount) })) },
      });
      await this.emit(txc, SalesEvents.paymentVoided.eventType, after, `customer_payment:${paymentId}:voided`);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<PaymentFull> {
    const p = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!p) throw notFound('Payment');
    return p;
  }

  list(ctx: ServiceContext, f: Parameters<CustomerPaymentRepository['list']>[2], page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<PaymentFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Payment');
    return this.get(ctx, id);
  }

  /**
   * Locks the payment, then each invoice in a fixed (id) order — so two
   * concurrent allocations can neither over-apply nor deadlock.
   */
  private async allocateIn(ctx: TxContext, paymentId: string, allocations: AllocationInput[]): Promise<void> {
    const payment = await this.locked(ctx, paymentId);
    if (payment.status !== 'recorded') throw businessRule('payment_void', 'A voided payment cannot be allocated.');
    const plan = planAllocations(
      allocations.map((a) => ({ documentId: a.invoiceId, amount: a.amount })),
      { amount: money(payment.amount), amountApplied: money(payment.amountApplied) },
    );
    for (const a of plan.ordered) {
      await invoiceService.applyPayment(ctx, a.documentId, payment.customerId, a.amount);
      await this.repo.addAllocation(ctx.db, ctx.organisationId, paymentId, a.documentId, toAmountString(a.amount));
    }
    await this.repo.update(ctx.db, ctx.organisationId, paymentId, { amountApplied: toAmountString(dec(money(payment.amountApplied)).plus(plan.total)) });
  }

  private async emit(ctx: TxContext, eventType: string, p: PaymentFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'customer_payment',
      aggregateId: p.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { paymentId: p.id, paymentNumber: p.paymentNumber, customerId: p.customerId, amount: money(p.amount), amountApplied: money(p.amountApplied) },
    });
  }
}

export const customerPaymentService = new CustomerPaymentService();
