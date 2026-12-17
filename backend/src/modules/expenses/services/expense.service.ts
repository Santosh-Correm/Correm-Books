import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { dec, toAmountString } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { ExpenseStatus } from '../../../generated/tenant/client.js';
import { accountService, postingService, type PostingLineInput } from '../../accounting/index.js';
import { customerService } from '../../customers/index.js';
import { supplierMayChargeGst, supplyTypeOf } from '../../gst/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { computeDocumentLines } from '../../shared/document-lines.js';
import { movesMoney } from '../../shared/document-posting.js';
import { purchaseCostLines, purchaseRoundOffLine } from '../../shared/purchase-posting.js';
import { vendorService } from '../../vendors/index.js';
import { ExpenseEvents } from '../events/expense.events.js';
import { ExpenseRepository, type ExpenseFilter, type ExpenseFull } from '../repositories/expense.repository.js';
import type { ExpenseCreateInput, ExpenseUpdateInput } from '../validators/expense.schema.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';

registerUniqueConstraint('expenses_number_key', 'An expense with this number already exists.', 'expenseNumber');

const EDITABLE: readonly ExpenseStatus[] = ['draft', 'rejected'];

export interface ReimbursementInput {
  reimbursementDate?: string | undefined;
  paidFromAccountId: string;
  reference?: string | null | undefined;
}

/**
 * Module 10 — expenses with an approval step.
 *   draft → submitted → approved (posted) [→ reimbursed, for employee-paid]
 *   submitted → rejected → (edited) → submitted …
 *   approved → void (posting reversed); reimbursed must have its reimbursement voided first.
 * Users with the approve permission may approve a draft directly (recording an
 * expense they incurred themselves). Who may approve is the role permission
 * `expenses:approve`; multi-level approval policies belong to Module 13.
 *
 * Posting at approval (the purchase cost rules shared with bills):
 *   Dr expense account(s) · Dr Input GST (when claimable)
 *   Cr paid-through account (company-paid) or Cr Employee Reimbursements (employee-paid)
 * Reimbursement: Dr Employee Reimbursements / Cr bank or cash.
 */
export class ExpenseService {
  constructor(private readonly repo = new ExpenseRepository()) {}

  async create(ctx: ServiceContext, input: ExpenseCreateInput): Promise<ExpenseFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input);
      const expenseNumber = await settingsService.nextNumber(txc, 'expense');
      const e = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, expenseNumber, status: 'draft' }, prepared.lineRows(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'expense.created', entityType: 'expense', entityId: e.id, metadata: { expenseNumber, total: money(e.total), paidBy: e.paidBy } });
      return e;
    });
  }

  /** Edits a draft or rejected expense; a rejected one goes back to draft. */
  async update(ctx: ServiceContext, id: string, input: ExpenseUpdateInput): Promise<ExpenseFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (!EDITABLE.includes(before.status)) throw invalidTransition('Expense', before.status, 'edited (only drafts and rejected expenses can be edited)');
      const paidBy = input.paidBy ?? before.paidBy;
      const merged: ExpenseCreateInput = {
        expenseDate: input.expenseDate ?? fromDbDate(before.expenseDate),
        paidBy,
        paidThroughAccountId: input.paidThroughAccountId === undefined ? (paidBy === 'company' ? before.paidThroughAccountId : null) : input.paidThroughAccountId,
        employeeName: input.employeeName === undefined ? (paidBy === 'employee' ? before.employeeName : null) : input.employeeName,
        vendorId: input.vendorId === undefined ? before.vendorId : input.vendorId,
        customerId: input.customerId === undefined ? before.customerId : input.customerId,
        billable: input.billable ?? before.billable,
        reference: input.reference === undefined ? before.reference : input.reference,
        sourceOfSupply: input.sourceOfSupply === undefined ? before.sourceOfSupply : input.sourceOfSupply,
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        lines: input.lines ?? before.lines.map((l) => ({ accountId: l.accountId, description: l.description, hsnSac: l.hsnSac, amount: money(l.amount), taxRateId: l.taxRateId })),
      };
      const prepared = await this.prepare(txc, merged);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, status: 'draft', rejectedAt: null, rejectionReason: null }), true, 'Expense');
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'expense.updated', entityType: 'expense', entityId: id, changes: { total: { from: money(before.total), to: money(after.total) } } });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const e = await this.locked({ ...ctx, db: tx }, id);
      if (!EDITABLE.includes(e.status)) throw invalidTransition('Expense', e.status, 'deleted (void it instead)');
      await this.repo.delete(tx, ctx.organisationId, id);
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'expense', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'expense.deleted', entityType: 'expense', entityId: id, metadata: { expenseNumber: e.expenseNumber } });
    });
  }

  async submit(ctx: ServiceContext, id: string, version: number): Promise<ExpenseFull> {
    return this.transition(ctx, id, version, ['draft', 'rejected'], 'submitted', async (txc, e) => {
      assertVersionedUpdate(await this.repo.update(txc.db, txc.organisationId, id, version, { status: 'submitted', submittedAt: new Date(), submittedBy: txc.actor.userId ?? null, rejectedAt: null, rejectionReason: null }), true, 'Expense');
      await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'expense.submitted', entityType: 'expense', entityId: id, metadata: { total: money(e.total) } });
      return ExpenseEvents.submitted.eventType;
    });
  }

  async reject(ctx: ServiceContext, id: string, version: number, reason: string): Promise<ExpenseFull> {
    return this.transition(ctx, id, version, ['submitted'], 'rejected', async (txc) => {
      assertVersionedUpdate(await this.repo.update(txc.db, txc.organisationId, id, version, { status: 'rejected', rejectedAt: new Date(), rejectionReason: reason }), true, 'Expense');
      await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'expense.rejected', entityType: 'expense', entityId: id, metadata: { reason } });
      return ExpenseEvents.rejected.eventType;
    });
  }

  /** Approves a submitted (or draft) expense and posts it in the same transaction. */
  async approve(ctx: ServiceContext, id: string, version: number): Promise<ExpenseFull> {
    return this.transition(ctx, id, version, ['submitted', 'draft'], 'approved', async (txc, e) => {
      await this.post(txc, e);
      assertVersionedUpdate(await this.repo.update(txc.db, txc.organisationId, id, version, { status: 'approved', approvedAt: new Date(), approvedBy: txc.actor.userId ?? null }), true, 'Expense');
      await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'expense.approved', entityType: 'expense', entityId: id, metadata: { total: money(e.total), submittedBy: e.submittedBy } });
      return ExpenseEvents.approved.eventType;
    });
  }

  /**
   * Pays back an employee-paid expense, exactly once: the expense row is locked
   * and must still be approved, and the HTTP layer adds an Idempotency-Key.
   */
  async reimburseIn(txc: TxContext, id: string, input: ReimbursementInput): Promise<ExpenseFull> {
    const e = await this.locked(txc, id);
    if (e.paidBy !== 'employee') throw businessRule('not_reimbursable', 'Only expenses paid personally by an employee are reimbursed.');
    if (e.status === 'reimbursed') throw businessRule('already_reimbursed', `Expense ${e.expenseNumber} has already been reimbursed.`);
    if (e.status !== 'approved') throw invalidTransition('Expense', e.status, 'reimbursed (approve it first)');
    const date = input.reimbursementDate ?? todayIst();
    if (date < fromDbDate(e.expenseDate)) throw businessRule('invalid_date', 'A reimbursement cannot be dated before the expense.');
    await accountService.requireUsable(txc.db, txc.organisationId, input.paidFromAccountId, 'payment', 'Paid from');
    await postingService.post(txc, {
      sourceModule: 'expenses',
      sourceType: 'expense_reimbursement',
      sourceId: e.id,
      sourceNumber: e.expenseNumber,
      // Versioned: a reimbursement voided earlier must not be replayed for a new one.
      idempotencyKey: `expense:${e.id}:reimburse:v${String(e.version)}`,
      transactionDate: date,
      description: `Reimbursement of expense ${e.expenseNumber} to ${e.employeeName ?? 'employee'}`,
      reference: input.reference ?? null,
      lines: [
        { systemKey: 'employee_reimbursements', debit: money(e.total), description: e.employeeName },
        { accountId: input.paidFromAccountId, credit: money(e.total) },
      ],
    });
    assertVersionedUpdate(
      await this.repo.update(txc.db, txc.organisationId, id, e.version, {
        status: 'reimbursed', reimbursedAt: new Date(), reimbursementDate: toDbDate(date), reimbursedFromAccountId: input.paidFromAccountId, reimbursementReference: input.reference ?? null,
      }),
      true,
      'Expense',
    );
    const after = await this.get(txc, id);
    await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'expense.reimbursed', entityType: 'expense', entityId: id, metadata: { amount: money(e.total), date } });
    // Versioned: a reimbursement can be voided and the expense reimbursed again.
    await this.emit(txc, ExpenseEvents.reimbursed.eventType, after, `expense:${id}:reimbursed:v${String(after.version)}`);
    return after;
  }

  /** Reverses a reimbursement (e.g. a bounced cheque); the expense is approved and unpaid again. */
  async voidReimbursement(ctx: ServiceContext, id: string, reason: string): Promise<ExpenseFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const e = await this.locked(txc, id);
      if (e.status !== 'reimbursed' || !e.reimbursementDate) throw invalidTransition('Expense', e.status, 'reimbursement voided');
      const posting = await postingService.activePostingFor(txc, 'expense_reimbursement', id);
      if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(e.reimbursementDate), reason: `Reimbursement of ${e.expenseNumber} voided: ${reason}`, idempotencyKey: `expense:${id}:reimburse:void:v${String(e.version)}` });
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, e.version, { status: 'approved', reimbursedAt: null, reimbursementDate: null, reimbursedFromAccountId: null, reimbursementReference: null }),
        true,
        'Expense',
      );
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'expense.reimbursement_voided', entityType: 'expense', entityId: id, metadata: { reason } });
      await this.emit(txc, ExpenseEvents.reimbursementVoided.eventType, after, `expense:${id}:reimbursement_voided:v${String(after.version)}`);
      return after;
    });
  }

  /** Voids an approved expense: its posting is reversed on the expense date. */
  async void(ctx: ServiceContext, id: string, reason: string): Promise<ExpenseFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const e = await this.locked(txc, id);
      if (e.status === 'reimbursed') throw businessRule('expense_reimbursed', 'Void the reimbursement first.');
      if (e.status !== 'approved') throw invalidTransition('Expense', e.status, 'void (only approved expenses are voided; delete drafts)');
      const posting = await postingService.activePostingFor(txc, 'expense', id);
      if (posting) await postingService.reverse(txc, posting.id, { date: fromDbDate(e.expenseDate), reason: `Expense ${e.expenseNumber} voided: ${reason}`, idempotencyKey: `expense:${id}:void` });
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, e.version, { status: 'void', voidedAt: new Date(), voidReason: reason }), true, 'Expense');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'expense.voided', entityType: 'expense', entityId: id, metadata: { reason } });
      await this.emit(txc, ExpenseEvents.voided.eventType, after, `expense:${id}:voided`);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<ExpenseFull> {
    const e = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!e) throw notFound('Expense');
    return e;
  }

  list(ctx: ServiceContext, f: ExpenseFilter, sort: Parameters<ExpenseRepository['list']>[3], page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, sort, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<ExpenseFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Expense');
    return this.get(ctx, id);
  }

  /** Locks, checks the state and version, runs the change, emits the event — one transaction. */
  private async transition(
    ctx: ServiceContext,
    id: string,
    version: number,
    from: readonly ExpenseStatus[],
    to: ExpenseStatus,
    change: (txc: TxContext, e: ExpenseFull) => Promise<string>,
  ): Promise<ExpenseFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const e = await this.locked(txc, id);
      if (!from.includes(e.status)) throw invalidTransition('Expense', e.status, to);
      if (e.version !== version) assertVersionedUpdate(0, true, 'Expense');
      const eventType = await change(txc, e);
      const after = await this.get(txc, id);
      await this.emit(txc, eventType, after, `expense:${id}:${to}:v${String(after.version)}`);
      return after;
    });
  }

  private async post(ctx: TxContext, e: ExpenseFull): Promise<void> {
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const claimable = settings.gstRegistered && !settings.compositionScheme;
    const credit: PostingLineInput =
      e.paidBy === 'company' && e.paidThroughAccountId
        ? { accountId: e.paidThroughAccountId, credit: money(e.total) }
        : { systemKey: 'employee_reimbursements', credit: money(e.total), description: e.employeeName };
    const lines: PostingLineInput[] = [
      ...purchaseCostLines(
        {
          reverseCharge: false,
          cgstTotal: money(e.cgstTotal),
          sgstTotal: money(e.sgstTotal),
          igstTotal: money(e.igstTotal),
          lines: e.lines.map((l) => ({ accountId: l.accountId, taxableAmount: money(l.taxableAmount), taxAmount: toAmountString(dec(money(l.cgstAmount)).plus(dec(money(l.sgstAmount))).plus(dec(money(l.igstAmount)))) })),
        },
        claimable,
      ),
      credit,
      ...purchaseRoundOffLine(money(e.roundOff)),
    ];
    if (!movesMoney(lines)) return;
    await postingService.post(ctx, {
      sourceModule: 'expenses',
      sourceType: 'expense',
      sourceId: e.id,
      sourceNumber: e.expenseNumber,
      idempotencyKey: `expense:${e.id}:post`,
      transactionDate: fromDbDate(e.expenseDate),
      description: `Expense ${e.expenseNumber}${e.vendor ? ` — ${e.vendor.displayName}` : ''}${e.paidBy === 'employee' ? ` (paid by ${e.employeeName ?? 'employee'})` : ''}`,
      reference: e.reference,
      lines,
    });
  }

  /** Validates parties and accounts, and computes the lines on the server. */
  private async prepare(ctx: TxContext, input: ExpenseCreateInput) {
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    if (input.paidBy === 'company') {
      if (!input.paidThroughAccountId) throw businessRule('paid_through_required', 'Choose the bank, cash or credit card account that paid.');
      if (input.employeeName) throw businessRule('employee_not_allowed', 'A company-paid expense has no employee to reimburse.');
      await accountService.requireUsable(ctx.db, ctx.organisationId, input.paidThroughAccountId, 'payment', 'Paid through');
    } else {
      if (!input.employeeName) throw businessRule('employee_required', 'Name the employee who paid and is to be reimbursed.');
      if (input.paidThroughAccountId) throw businessRule('paid_through_not_allowed', 'An employee-paid expense is paid back by a reimbursement, not a paid-through account.');
    }
    const vendor = input.vendorId ? await vendorService.requireActive(ctx, input.vendorId) : null;
    const customer = input.customerId ? await customerService.requireActive(ctx, input.customerId) : null;
    const billable = input.billable ?? false;
    if (billable && !customer) throw businessRule('customer_required', 'A billable expense needs the customer it is billed to.');
    const sourceOfSupply = input.sourceOfSupply ?? vendor?.sourceOfSupply ?? settings.stateCode;
    const taxed = input.lines.some((l) => l.taxRateId);
    if (taxed && !settings.stateCode) throw businessRule('organisation_state_required', 'Set your business state in Settings; it decides whether CGST/SGST or IGST applies.');
    const supplyType = supplyTypeOf(sourceOfSupply, settings.stateCode);
    const taxInclusive = input.taxInclusive ?? false;
    const lines = [];
    for (const [i, l] of input.lines.entries()) {
      // The category (account) names the line when no description is given.
      const account = await accountService.requireUsable(ctx.db, ctx.organisationId, l.accountId, 'expense_or_asset', `Line ${String(i + 1)}`);
      lines.push({ accountId: l.accountId, description: l.description ?? account.name, hsnSac: l.hsnSac ?? null, quantity: '1', rate: l.amount, taxRateId: l.taxRateId ?? null });
    }
    const computed = await computeDocumentLines(
      ctx,
      lines,
      { use: 'purchase', supplyType, taxInclusive, roundTotalToRupee: false, gstAllowed: vendor ? supplierMayChargeGst(vendor.gstTreatment) : true },
    );
    const t = computed.totals;
    return {
      header: {
        expenseDate: toDbDate(input.expenseDate ?? todayIst()),
        paidBy: input.paidBy,
        paidThroughAccountId: input.paidBy === 'company' ? (input.paidThroughAccountId ?? null) : null,
        employeeName: input.paidBy === 'employee' ? (input.employeeName ?? null) : null,
        vendorId: vendor?.id ?? null,
        customerId: customer?.id ?? null,
        billable,
        reference: input.reference ?? null,
        sourceOfSupply: sourceOfSupply ?? null,
        supplyType,
        taxInclusive,
        subTotal: t.subTotal,
        taxableTotal: t.taxableTotal,
        cgstTotal: t.cgstTotal,
        sgstTotal: t.sgstTotal,
        igstTotal: t.igstTotal,
        taxTotal: t.taxTotal,
        roundOff: t.roundOff,
        total: t.total,
        notes: input.notes ?? null,
      },
      lineRows: (organisationId: number) =>
        computed.lines.map((l) => ({
          organisationId,
          lineNumber: l.lineNumber,
          accountId: l.accountId,
          description: l.description,
          hsnSac: l.hsnSac,
          taxRateId: l.taxRateId,
          taxRatePercent: l.taxRatePercent,
          amount: l.rate,
          taxableAmount: l.taxableAmount,
          cgstAmount: l.cgstAmount,
          sgstAmount: l.sgstAmount,
          igstAmount: l.igstAmount,
          totalAmount: l.totalAmount,
        })),
    };
  }

  private async emit(ctx: TxContext, eventType: string, e: ExpenseFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'expense',
      aggregateId: e.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { expenseId: e.id, expenseNumber: e.expenseNumber, total: money(e.total), status: e.status, paidBy: e.paidBy, customerId: e.customerId, billable: e.billable },
    });
  }
}

export const expenseService = new ExpenseService();
