import { AppError, businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { formatCalendarDate as formatDateIn } from '../../../common/utils/dates.js';
import { fromDbDate, money, toDbDate } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Account, PayrollRunStatus } from '../../../generated/tenant/client.js';
import { accountService, postingService, type PostingLineInput } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { componentName, isNegative, isPositive, payTotals, runTotals } from '../domain/payroll-math.js';
import { PayrollEvents } from '../events/payroll.events.js';
import { EmployeeRepository } from '../repositories/employee.repository.js';
import { PayrollRepository, type PayrollFilter, type PayrollLineRow, type PayrollRunFull, type PayrollSort } from '../repositories/payroll.repository.js';
import type { PayrollCreateInput, PayrollPayInput, PayrollUpdateInput } from '../validators/payroll.schema.js';
import { employeeDisplayName, employeeLookup } from './employee-lookup.js';

registerUniqueConstraint('payroll_runs_number_key', 'A payroll run with this number already exists.', 'payrollNumber');

/** Liability subtypes that may hold net pay owed and deductions withheld. */
const PAYROLL_LIABILITY_SUBTYPES: ReadonlySet<string> = new Set(['other_current_liability', 'other_liability']);
/** System liabilities that other modules compute (GST, expense reimbursements): never a payroll account. */
const NOT_FOR_PAYROLL_KEYS: ReadonlySet<string> = new Set(['output_cgst', 'output_sgst', 'output_igst', 'reverse_charge_payable', 'employee_reimbursements']);
/** Name of the default chart's salary expense account. */
const SALARY_EXPENSE_NAME = 'salaries and employee wages';
/** Most employees loaded into one run (matches the maximum lines of a run). */
const MAX_EMPLOYEES = 500;

export const isPayrollExpenseAccount = (a: Pick<Account, 'type'>) => a.type === 'expense';
export const isPayrollLiabilityAccount = (a: Pick<Account, 'type' | 'subtype' | 'systemKey'>) =>
  a.type === 'liability' && PAYROLL_LIABILITY_SUBTYPES.has(a.subtype) && !(a.systemKey !== null && NOT_FOR_PAYROLL_KEYS.has(a.systemKey));

interface Prepared {
  header: {
    periodStart: Date;
    periodEnd: Date;
    payDate: Date;
    expenseAccountId: string;
    payableAccountId: string;
    deductionsAccountId: string | null;
    grossTotal: string;
    deductionsTotal: string;
    netTotal: string;
    notes: string | null;
  };
  lines: PayrollLineRow[];
}

/**
 * Module 11 — MANUAL payroll runs.
 *   draft → approved (posted) → paid (payment posted)
 *   approved | paid → void (payment and approval postings reversed); drafts are deleted.
 *
 * Every earning and deduction is typed by the user; the only arithmetic is
 * gross = Σ earnings, deductions = Σ deductions, net = gross − deductions.
 * Nothing statutory (PF, ESI, professional tax, TDS on salary) is calculated,
 * suggested or filed.
 *
 * Approval posts ONE journal on the pay date:
 *   Dr salary expense (gross) / Cr net pay payable (net) / Cr deductions payable (deductions, when > 0)
 * Payment: Dr net pay payable / Cr bank or cash (net), on the payment date.
 */
export class PayrollService {
  constructor(
    private readonly repo = new PayrollRepository(),
    private readonly employees = new EmployeeRepository(),
  ) {}

  async create(ctx: ServiceContext, input: PayrollCreateInput): Promise<PayrollRunFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input, null);
      const payrollNumber = await settingsService.nextNumber(txc, 'payroll_run');
      const id = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, payrollNumber, status: 'draft' }, prepared.lines);
      const r = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'payroll_run.created', entityType: 'payroll_run', entityId: id, metadata: this.auditTotals(r) });
      return r;
    });
  }

  /** Edits a draft run; its lines are replaced when sent and everything is checked again. */
  async update(ctx: ServiceContext, id: string, input: PayrollUpdateInput): Promise<PayrollRunFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition('Payroll run', before.status, 'edited (only drafts can be edited; void an approved run instead)');
      if (before.version !== input.version) assertVersionedUpdate(0, true, 'Payroll run');
      const merged: PayrollCreateInput = {
        periodStart: input.periodStart ?? fromDbDate(before.periodStart),
        periodEnd: input.periodEnd ?? fromDbDate(before.periodEnd),
        payDate: input.payDate ?? fromDbDate(before.payDate),
        expenseAccountId: input.expenseAccountId ?? before.expenseAccountId,
        payableAccountId: input.payableAccountId ?? before.payableAccountId,
        deductionsAccountId: input.deductionsAccountId === undefined ? before.deductionsAccountId : input.deductionsAccountId,
        notes: input.notes === undefined ? before.notes : input.notes,
        lines: input.lines ?? before.lines.map((l) => ({ employeeId: l.employeeId, components: l.components.map((c) => ({ kind: c.kind, name: c.name, amount: money(c.amount) })) })),
      };
      const prepared = await this.prepare(txc, merged, id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, prepared.header), true, 'Payroll run');
      if (input.lines) await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lines);
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'payroll_run.updated',
        entityType: 'payroll_run',
        entityId: id,
        changes: {
          ...(money(before.grossTotal) !== money(after.grossTotal) ? { grossTotal: { from: money(before.grossTotal), to: money(after.grossTotal) } } : {}),
          ...(money(before.netTotal) !== money(after.netTotal) ? { netTotal: { from: money(before.netTotal), to: money(after.netTotal) } } : {}),
          ...(before.lines.length !== after.lines.length ? { employeeCount: { from: before.lines.length, to: after.lines.length } } : {}),
        },
        metadata: { linesReplaced: Boolean(input.lines) },
      });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const r = await this.locked({ ...ctx, db: tx }, id);
      if (r.status !== 'draft') throw invalidTransition('Payroll run', r.status, 'deleted (only drafts are deleted; void it instead)');
      await this.repo.delete(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'payroll_run.deleted', entityType: 'payroll_run', entityId: id, metadata: { payrollNumber: r.payrollNumber } });
    });
  }

  /** Approves a draft and posts its single journal in the same transaction (a repeated request finds it approved). */
  async approve(ctx: ServiceContext, id: string, version: number): Promise<PayrollRunFull> {
    return this.transition(ctx, id, version, ['draft'], 'approved', async (txc, r) => {
      // Everything is checked again: employees, overlapping periods and accounts may have changed since the draft was saved.
      const prepared = await this.prepare(
        txc,
        {
          periodStart: fromDbDate(r.periodStart), periodEnd: fromDbDate(r.periodEnd), payDate: fromDbDate(r.payDate),
          expenseAccountId: r.expenseAccountId, payableAccountId: r.payableAccountId, deductionsAccountId: r.deductionsAccountId, notes: r.notes,
          lines: r.lines.map((l) => ({ employeeId: l.employeeId, components: l.components.map((c) => ({ kind: c.kind, name: c.name, amount: money(c.amount) })) })),
        },
        r.id,
      );
      const t = prepared.header;
      if (!isPositive(t.grossTotal)) throw businessRule('payroll_empty', 'There is nothing to post: the run has no earnings. Enter the pay before approving.');
      const lines: PostingLineInput[] = [
        { accountId: t.expenseAccountId, debit: t.grossTotal, description: 'Gross pay' },
        ...(isPositive(t.netTotal) ? [{ accountId: t.payableAccountId, credit: t.netTotal, description: 'Net pay payable' }] : []),
        ...(isPositive(t.deductionsTotal) && t.deductionsAccountId ? [{ accountId: t.deductionsAccountId, credit: t.deductionsTotal, description: 'Deductions withheld' }] : []),
      ];
      await postingService.post(txc, {
        sourceModule: 'employees',
        sourceType: 'payroll_run',
        sourceId: r.id,
        sourceNumber: r.payrollNumber,
        idempotencyKey: `payroll_run:${r.id}:post`,
        transactionDate: fromDbDate(r.payDate),
        description: `Payroll ${r.payrollNumber} for ${formatDateIn(fromDbDate(r.periodStart))} to ${formatDateIn(fromDbDate(r.periodEnd))} (${String(r.lines.length)} employee${r.lines.length === 1 ? '' : 's'})`,
        lines,
      });
      assertVersionedUpdate(await this.repo.update(txc.db, txc.organisationId, id, version, { ...t, status: 'approved', approvedAt: new Date() }), true, 'Payroll run');
      await auditService.record(txc.db, txc.organisationId, txc.actor, { action: 'payroll_run.approved', entityType: 'payroll_run', entityId: id, metadata: this.auditTotals(r) });
      return PayrollEvents.approved.eventType;
    });
  }

  /** Records the payment of the net pay of an approved run (exactly once: the row is locked and must still be approved). */
  async pay(ctx: ServiceContext, id: string, input: PayrollPayInput): Promise<PayrollRunFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const r = await this.locked(txc, id);
      if (r.status === 'paid') throw businessRule('already_paid', `Payroll ${r.payrollNumber} has already been paid.`);
      if (r.status !== 'approved') throw invalidTransition('Payroll run', r.status, 'paid (approve it first)');
      if (r.version !== input.version) assertVersionedUpdate(0, true, 'Payroll run');
      const payDate = fromDbDate(r.payDate);
      if (input.paymentDate < payDate) throw businessRule('invalid_date', `The payment cannot be dated before the pay date (${formatDateIn(payDate)}).`, { field: 'paymentDate' });
      const net = money(r.netTotal);
      if (!isPositive(net)) throw businessRule('nothing_to_pay', 'The net pay of this run is zero; there is nothing to pay.');
      await accountService.requireUsable(tx, ctx.organisationId, input.paidThroughAccountId, 'payment', 'Paid through');
      await postingService.post(txc, {
        sourceModule: 'employees',
        sourceType: 'payroll_payment',
        sourceId: r.id,
        sourceNumber: r.payrollNumber,
        idempotencyKey: `payroll_run:${r.id}:pay`,
        transactionDate: input.paymentDate,
        description: `Net pay of payroll ${r.payrollNumber}`,
        reference: input.reference ?? null,
        lines: [
          { accountId: r.payableAccountId, debit: net, description: 'Net pay paid' },
          { accountId: input.paidThroughAccountId, credit: net },
        ],
      });
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, r.version, {
          status: 'paid', paidAt: new Date(), paymentDate: toDbDate(input.paymentDate), paidThroughAccountId: input.paidThroughAccountId, paymentReference: input.reference ?? null,
        }),
        true,
        'Payroll run',
      );
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'payroll_run.paid', entityType: 'payroll_run', entityId: id, metadata: { payrollNumber: r.payrollNumber, netTotal: net, paymentDate: input.paymentDate } });
      await this.emit(txc, PayrollEvents.paid.eventType, after, `payroll_run:${id}:paid`);
      return after;
    });
  }

  /** Voids an approved or paid run: the payment posting (if any), then the approval posting, are reversed on their own dates. */
  async void(ctx: ServiceContext, id: string, version: number, reason: string): Promise<PayrollRunFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const r = await this.locked(txc, id);
      if (r.status === 'draft') throw invalidTransition('Payroll run', r.status, 'void (delete a draft instead)');
      if (r.status === 'void') throw invalidTransition('Payroll run', r.status, 'void');
      if (r.version !== version) assertVersionedUpdate(0, true, 'Payroll run');
      const payment = await postingService.activePostingFor(txc, 'payroll_payment', id);
      if (payment) {
        await postingService.reverse(txc, payment.id, { date: fromDbDate(r.paymentDate ?? payment.entryDate), reason: `Payroll ${r.payrollNumber} voided: ${reason}`, idempotencyKey: `payroll_run:${id}:pay:void` });
      }
      const approval = await postingService.activePostingFor(txc, 'payroll_run', id);
      if (approval) {
        await postingService.reverse(txc, approval.id, { date: fromDbDate(r.payDate), reason: `Payroll ${r.payrollNumber} voided: ${reason}`, idempotencyKey: `payroll_run:${id}:void` });
      }
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, r.version, { status: 'void', voidedAt: new Date(), voidReason: reason }), true, 'Payroll run');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'payroll_run.voided', entityType: 'payroll_run', entityId: id, metadata: { payrollNumber: r.payrollNumber, reason, wasPaid: r.status === 'paid' } });
      await this.emit(txc, PayrollEvents.voided.eventType, after, `payroll_run:${id}:voided`);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<PayrollRunFull> {
    const r = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!r) throw notFound('Payroll run');
    return r;
  }

  /** The run's current (not reversed) approval and payment postings. */
  async journalsOf(ctx: TxContext, id: string): Promise<{ approval: { id: string; entryNumber: string } | null; payment: { id: string; entryNumber: string } | null }> {
    const [approval, payment] = await Promise.all([postingService.activePostingFor(ctx, 'payroll_run', id), postingService.activePostingFor(ctx, 'payroll_payment', id)]);
    const ref = (j: { id: string; entryNumber: { toString(): string } } | null) => (j ? { id: j.id, entryNumber: j.entryNumber.toString() } : null);
    return { approval: ref(approval), payment: ref(payment) };
  }

  list(ctx: ServiceContext, f: PayrollFilter, sort: PayrollSort, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, sort, offsetOf(page), page.pageSize);
  }

  /** The runs one employee is on, with that employee's figures. */
  async historyOf(ctx: ServiceContext, employeeId: string, page: PageQuery) {
    await employeeLookup.get(ctx, employeeId);
    return this.repo.historyOf(ctx.db, ctx.organisationId, employeeId, offsetOf(page), page.pageSize);
  }

  /**
   * What a new run starts from: active employees with their standing pay,
   * the accounts each choice accepts, and existing accounts that fit by name.
   * Nothing is invented: when the chart has no suitable account, none is suggested.
   */
  async defaults(ctx: ServiceContext) {
    const [employees, accounts] = await Promise.all([this.employees.activeWithComponents(ctx.db, ctx.organisationId, MAX_EMPLOYEES), accountService.list(ctx, { isActive: true })]);
    const expense = accounts.filter(isPayrollExpenseAccount);
    const liability = accounts.filter(isPayrollLiabilityAccount);
    const candidates = accounts.filter((a) => a.type === 'asset' || a.type === 'liability');
    const usable = await Promise.all(
      candidates.map((a) =>
        accountService.requireUsable(ctx.db, ctx.organisationId, a.id, 'payment', 'Paid through').then(
          () => true,
          (err: unknown) => {
            if (err instanceof AppError) return false;
            throw err;
          },
        ),
      ),
    );
    const payment = candidates.filter((_, i) => usable[i]);
    const option = (a: Account) => ({ id: a.id, name: a.name, code: a.code, subtype: a.subtype });
    const named = (list: Account[], re: RegExp, not?: RegExp) => list.find((a) => re.test(a.name) && !(not && not.test(a.name)))?.id ?? null;
    const payableAccountId = named(liability, /salar|wage|payroll|net pay/i, /deduction|withh/i);
    const deductionsAccountId = named(
      liability.filter((a) => a.id !== payableAccountId),
      /deduction|withh/i,
    );
    return {
      employees: employees.map((e) => ({
        id: e.id, employeeNumber: e.employeeNumber, displayName: employeeDisplayName(e), department: e.department, designation: e.designation,
        components: e.salaryComponents.map((c) => ({ kind: c.kind, name: c.name, amount: money(c.amount), position: c.position })),
      })),
      accounts: { expense: expense.map(option), liability: liability.map(option), payment: payment.map(option) },
      suggested: {
        expenseAccountId: expense.find((a) => a.name.trim().toLowerCase() === SALARY_EXPENSE_NAME)?.id ?? null,
        payableAccountId,
        deductionsAccountId,
      },
    };
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<PayrollRunFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Payroll run');
    return this.get(ctx, id);
  }

  /** Locks, checks the state and version, runs the change, emits the event — one transaction. */
  private async transition(
    ctx: ServiceContext,
    id: string,
    version: number,
    from: readonly PayrollRunStatus[],
    to: PayrollRunStatus,
    change: (txc: TxContext, r: PayrollRunFull) => Promise<string>,
  ): Promise<PayrollRunFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const r = await this.locked(txc, id);
      if (!from.includes(r.status)) throw invalidTransition('Payroll run', r.status, to);
      if (r.version !== version) assertVersionedUpdate(0, true, 'Payroll run');
      const eventType = await change(txc, r);
      const after = await this.get(txc, id);
      await this.emit(txc, eventType, after, `payroll_run:${id}:${to}`);
      return after;
    });
  }

  /** An expense or liability account chosen on a run: exists, active, and of the right kind. */
  private async requireAccount(ctx: TxContext, id: string, kind: 'expense' | 'liability', label: string, field: string): Promise<Account> {
    let a: Account;
    try {
      a = await accountService.get(ctx.db, ctx.organisationId, id);
    } catch (err) {
      if (err instanceof AppError && err.status === 404) throw businessRule('account_unknown', `${label}: the account does not exist.`, { field });
      throw err;
    }
    if (!a.isActive) throw businessRule('account_inactive', `${label}: account "${a.name}" is inactive.`, { field });
    if (kind === 'expense' && !isPayrollExpenseAccount(a)) throw businessRule('account_not_allowed', `${label}: "${a.name}" is not an expense account. Choose an expense account such as Salaries and Employee Wages.`, { field });
    if (kind === 'liability' && !isPayrollLiabilityAccount(a)) {
      throw businessRule('account_not_allowed', `${label}: "${a.name}" cannot hold amounts owed to employees. Choose an other current liability account (create one in the Chart of Accounts if needed).`, { field });
    }
    return a;
  }

  /** Validates the run (accounts, employees, amounts, overlapping periods) and computes every total on the server. */
  private async prepare(ctx: TxContext, input: PayrollCreateInput, runId: string | null): Promise<Prepared> {
    if (input.periodEnd < input.periodStart) throw businessRule('invalid_period', 'The period cannot end before it starts.', { field: 'periodEnd' });
    await this.requireAccount(ctx, input.expenseAccountId, 'expense', 'Salary expense account', 'expenseAccountId');
    await this.requireAccount(ctx, input.payableAccountId, 'liability', 'Net pay payable account', 'payableAccountId');
    const deductionsAccountId = input.deductionsAccountId ?? null;
    if (deductionsAccountId) {
      if (deductionsAccountId === input.payableAccountId) {
        throw businessRule('deductions_account_same_as_payable', 'Use a separate liability account for deductions, so net pay owed and deductions withheld stay apart.', { field: 'deductionsAccountId' });
      }
      await this.requireAccount(ctx, deductionsAccountId, 'liability', 'Deductions payable account', 'deductionsAccountId');
    }

    const ids = input.lines.map((l) => l.employeeId);
    const seen = new Set<string>();
    for (const [i, id] of ids.entries()) {
      if (seen.has(id)) throw businessRule('duplicate_employee', `Line ${String(i + 1)}: this employee is already on the run.`, { field: `lines.${String(i)}.employeeId` });
      seen.add(id);
    }
    // Share locks: none of these employees can be deactivated or deleted until this transaction ends.
    const found = new Map((await this.employees.lockForPayroll(ctx.db, ctx.organisationId, ids)).map((e) => [e.id, e]));
    const lines: PayrollLineRow[] = [];
    for (const [i, l] of input.lines.entries()) {
      const field = `lines.${String(i)}`;
      const e = found.get(l.employeeId);
      if (!e) throw businessRule('employee_unknown', `Line ${String(i + 1)}: the employee does not exist.`, { field: `${field}.employeeId` });
      const name = employeeDisplayName(e);
      if (e.status !== 'active') throw businessRule('employee_inactive', `${name} (${e.employeeNumber}) is inactive. Reactivate the employee or remove them from the run.`, { field: `${field}.employeeId`, employeeId: e.id });
      const totals = payTotals(l.components);
      if (isNegative(totals.net)) {
        throw businessRule('net_pay_negative', `${name}: deductions of ₹${totals.deductions} are more than earnings of ₹${totals.gross}; net pay cannot be negative.`, { field, employeeId: e.id });
      }
      lines.push({
        employeeId: l.employeeId,
        lineNumber: i + 1,
        grossAmount: totals.gross,
        deductions: totals.deductions,
        netAmount: totals.net,
        components: l.components.map((c, p) => ({ kind: c.kind, name: componentName(c.name), amount: c.amount, position: p })),
      });
    }
    const t = runTotals(lines.map((l) => ({ gross: l.grossAmount, deductions: l.deductions, net: l.netAmount })));
    if (isPositive(t.deductions) && !deductionsAccountId) {
      throw businessRule('deductions_account_required', 'Choose the liability account the deductions are credited to.', { field: 'deductionsAccountId' });
    }

    // One employee, one run per period: serialised per organisation so two requests cannot both pass.
    await this.repo.lockOrganisationPayroll(ctx.db, ctx.organisationId);
    const clash = await this.repo.overlapping(ctx.db, ctx.organisationId, ids, toDbDate(input.periodStart), toDbDate(input.periodEnd), runId);
    const first = clash[0];
    if (first) {
      const e = found.get(first.employeeId);
      const run = first.payrollRun;
      throw businessRule(
        'payroll_period_overlap',
        `${e ? employeeDisplayName(e) : 'An employee'} is already on payroll ${run.payrollNumber} (${formatDateIn(fromDbDate(run.periodStart))} to ${formatDateIn(fromDbDate(run.periodEnd))}), which overlaps this period. Remove them, change the period, or void that run.`,
        { employeeId: first.employeeId, payrollRunId: run.id, payrollNumber: run.payrollNumber, conflicts: clash.length },
      );
    }

    return {
      header: {
        periodStart: toDbDate(input.periodStart),
        periodEnd: toDbDate(input.periodEnd),
        payDate: toDbDate(input.payDate),
        expenseAccountId: input.expenseAccountId,
        payableAccountId: input.payableAccountId,
        deductionsAccountId,
        grossTotal: t.gross,
        deductionsTotal: t.deductions,
        netTotal: t.net,
        notes: input.notes ?? null,
      },
      lines,
    };
  }

  /** Run-level figures only (never one employee's pay). */
  private auditTotals(r: PayrollRunFull) {
    return {
      payrollNumber: r.payrollNumber, periodStart: fromDbDate(r.periodStart), periodEnd: fromDbDate(r.periodEnd), payDate: fromDbDate(r.payDate),
      employeeCount: r.lines.length, grossTotal: money(r.grossTotal), deductionsTotal: money(r.deductionsTotal), netTotal: money(r.netTotal),
    };
  }

  private async emit(ctx: TxContext, eventType: string, r: PayrollRunFull, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'payroll_run',
      aggregateId: r.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: {
        payrollRunId: r.id, payrollNumber: r.payrollNumber, periodStart: fromDbDate(r.periodStart), periodEnd: fromDbDate(r.periodEnd), payDate: fromDbDate(r.payDate),
        status: r.status, employeeCount: r.lines.length, grossTotal: money(r.grossTotal), deductionsTotal: money(r.deductionsTotal), netTotal: money(r.netTotal),
      },
    });
  }
}

export const payrollService = new PayrollService();
