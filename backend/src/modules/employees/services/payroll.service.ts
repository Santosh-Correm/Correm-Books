import { AppError, businessRule, conflict, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { formatCalendarDate as formatDateIn } from '../../../common/utils/dates.js';
import { dec, toAmountString, ZERO, type Decimal } from '../../../common/money/money.js';
import { fromDbDate, money, toDbDate } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Account, PayrollRunStatus, Prisma } from '../../../generated/tenant/client.js';
import { accountService, postingService, type PostingLineInput } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { componentName, isNegative, isPositive, payTotals, runTotals } from '../domain/payroll-math.js';
import { anyStatutoryEnabled, calculateStatutory, STATUTORY_NOTICE, STATUTORY_ROUNDING, type StatutoryCode } from '../domain/statutory.js';
import { PayrollEvents } from '../events/payroll.events.js';
import { EmployeeRepository } from '../repositories/employee.repository.js';
import { PayrollRepository, type PayrollFilter, type PayrollLineRow, type PayrollRunFull, type PayrollSort } from '../repositories/payroll.repository.js';
import type { PayrollCreateInput, PayrollPayInput, PayrollUpdateInput } from '../validators/payroll.schema.js';
import { employeeDisplayName, employeeLookup } from './employee-lookup.js';
import { isPayrollExpenseAccount, isPayrollLiabilityAccount, requirePayrollAccount } from './payroll-accounts.js';
import { parseSnapshot, snapshotIsCurrent, statutoryService, type StatutorySnapshot, type StatutorySnapshotLine, type StatutoryState } from './statutory.service.js';

export { isPayrollExpenseAccount, isPayrollLiabilityAccount };

registerUniqueConstraint('payroll_runs_number_key', 'A payroll run with this number already exists.', 'payrollNumber');

/** Name of the default chart's salary expense account. */
const SALARY_EXPENSE_NAME = 'salaries and employee wages';
/** Most employees loaded into one run (matches the maximum lines of a run). */
const MAX_EMPLOYEES = 500;

/** A component of a run as handled here: typed by the user, or calculated from the statutory settings (statutoryCode set). */
interface RunComponentInput {
  kind: 'earning' | 'deduction';
  name: string;
  amount: string;
  pfWage?: boolean | undefined;
  statutoryCode?: StatutoryCode | null | undefined;
}
interface RunLineInput {
  employeeId: string;
  components: RunComponentInput[];
  /** Stored employer contributions (kept as they are at approval). */
  employerPf?: string | undefined;
  employerEsi?: string | undefined;
}
type RunInput = Omit<PayrollCreateInput, 'lines'> & { lines: RunLineInput[] };

/**
 * How statutory rows are handled while preparing a run:
 * - calculate: the user's rows are kept and the statutory rows are worked out again from the settings;
 * - keep: every stored row and employer amount is used as it is (approval).
 */
type StatutoryMode = { mode: 'calculate'; state: StatutoryState } | { mode: 'keep'; snapshot: StatutorySnapshot | null };

/** Run-level statutory amounts (decimal strings). */
interface StatutoryTotals {
  pfEmployee: string;
  pfEmployer: string;
  esiEmployee: string;
  esiEmployer: string;
  professionalTax: string;
  tds: string;
  /** Deductions typed by the user (credited to the run's deductions account). */
  otherDeductions: string;
  /** Employer PF + ESI. */
  employer: string;
}

interface StatutoryAccountsUsed {
  pf: string | null;
  esi: string | null;
  pt: string | null;
  tds: string | null;
  employer: string | null;
}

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
    employerContributionsTotal: string;
    notes: string | null;
  };
  /** What the statutory rows were calculated with (calculate mode only). */
  snapshot: StatutorySnapshot | null;
  statutory: StatutoryTotals;
  accounts: StatutoryAccountsUsed;
  lines: PayrollLineRow[];
}

/**
 * Module 11 — payroll runs.
 *   draft → approved (posted) → paid (payment posted)
 *   approved | paid → void (payment and approval postings reversed); drafts are deleted.
 *
 * Earnings and other deductions are typed by the user. PF, ESI, professional
 * tax and TDS on salary are added ONLY when the organisation switched them on
 * in its statutory settings, from the rates, ceilings, slabs and monthly TDS it
 * entered (domain/statutory.ts); nothing is built in, nothing is filed, and the
 * result is never presented as compliant. Statutory rows are recalculated
 * whenever a draft is saved or recalculated, never typed.
 *
 * Approval posts ONE journal on the pay date:
 *   Dr salary expense (gross) + Dr employer contribution account (employer PF + ESI)
 *   / Cr net pay payable (net) + Cr PF payable (employee + employer PF) + Cr ESI payable
 *   (employee + employer ESI) + Cr professional tax payable + Cr TDS payable
 *   + Cr deductions payable (the other, typed deductions)
 * With nothing statutory switched on this is exactly Dr expense / Cr net pay / Cr deductions.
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
      const state = await statutoryService.state(tx, ctx.organisationId);
      const prepared = await this.prepare(txc, input, null, { mode: 'calculate', state });
      const payrollNumber = await settingsService.nextNumber(txc, 'payroll_run');
      const id = await this.repo.create(
        tx,
        { ...prepared.header, statutorySnapshot: prepared.snapshot as unknown as Prisma.InputJsonValue, organisationId: ctx.organisationId, payrollNumber, status: 'draft' },
        prepared.lines,
      );
      const r = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'payroll_run.created', entityType: 'payroll_run', entityId: id, metadata: this.auditTotals(r) });
      return r;
    });
  }

  /**
   * Edits a draft run; its lines are replaced when sent and everything is
   * checked again. Statutory rows are always worked out again from the
   * current settings (the user's own rows are kept as they are).
   */
  async update(ctx: ServiceContext, id: string, input: PayrollUpdateInput): Promise<PayrollRunFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition('Payroll run', before.status, 'edited (only drafts can be edited; void an approved run instead)');
      if (before.version !== input.version) assertVersionedUpdate(0, true, 'Payroll run');
      const merged: RunInput = {
        periodStart: input.periodStart ?? fromDbDate(before.periodStart),
        periodEnd: input.periodEnd ?? fromDbDate(before.periodEnd),
        payDate: input.payDate ?? fromDbDate(before.payDate),
        expenseAccountId: input.expenseAccountId ?? before.expenseAccountId,
        payableAccountId: input.payableAccountId ?? before.payableAccountId,
        deductionsAccountId: input.deductionsAccountId === undefined ? before.deductionsAccountId : input.deductionsAccountId,
        notes: input.notes === undefined ? before.notes : input.notes,
        lines: input.lines ?? this.ownLines(before),
      };
      const state = await statutoryService.state(tx, ctx.organisationId);
      const prepared = await this.prepare(txc, merged, id, { mode: 'calculate', state });
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, statutorySnapshot: prepared.snapshot as unknown as Prisma.InputJsonValue }),
        true,
        'Payroll run',
      );
      // Statutory rows follow the settings, so the lines are rewritten even when only the header was sent.
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lines);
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

  /**
   * Works out a draft run's statutory rows again from the current settings
   * and employee details. The user's own rows are left exactly as they are.
   */
  async recalculate(ctx: ServiceContext, id: string, version: number): Promise<PayrollRunFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition('Payroll run', before.status, 'recalculated (only drafts are recalculated)');
      if (before.version !== version) assertVersionedUpdate(0, true, 'Payroll run');
      const state = await statutoryService.state(tx, ctx.organisationId);
      const prepared = await this.prepare(txc, { ...this.headerInput(before), lines: this.ownLines(before) }, id, { mode: 'calculate', state });
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, version, { ...prepared.header, statutorySnapshot: prepared.snapshot as unknown as Prisma.InputJsonValue }),
        true,
        'Payroll run',
      );
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lines);
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'payroll_run.recalculated',
        entityType: 'payroll_run',
        entityId: id,
        changes: {
          ...(money(before.deductionsTotal) !== money(after.deductionsTotal) ? { deductionsTotal: { from: money(before.deductionsTotal), to: money(after.deductionsTotal) } } : {}),
          ...(money(before.employerContributionsTotal) !== money(after.employerContributionsTotal)
            ? { employerContributionsTotal: { from: money(before.employerContributionsTotal), to: money(after.employerContributionsTotal) } }
            : {}),
        },
        metadata: { ...this.auditTotals(after), settingsVersion: state.version },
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
      // The statutory rows must have been worked out with the settings as they are now.
      const state = await statutoryService.state(txc.db, txc.organisationId);
      const snapshot = parseSnapshot(r.statutorySnapshot);
      if (!snapshotIsCurrent(snapshot, state)) {
        throw conflict(
          `The statutory deduction settings changed after ${r.payrollNumber} was calculated. Recalculate the run, check the figures, then approve it.`,
          { rule: 'statutory_settings_changed', calculatedWithVersion: snapshot?.settingsVersion ?? null, currentVersion: state.version },
        );
      }
      // Everything else is checked again: employees, overlapping periods and accounts may have changed since the draft was saved.
      const prepared = await this.prepare(
        txc,
        {
          ...this.headerInput(r),
          lines: r.lines.map((l) => ({
            employeeId: l.employeeId,
            employerPf: money(l.employerPf),
            employerEsi: money(l.employerEsi),
            components: l.components.map((c) => ({ kind: c.kind, name: c.name, amount: money(c.amount), pfWage: c.pfWage, statutoryCode: c.statutoryCode })),
          })),
        },
        r.id,
        { mode: 'keep', snapshot },
      );
      const t = prepared.header;
      const s = prepared.statutory;
      const a = prepared.accounts;
      if (!isPositive(t.grossTotal)) throw businessRule('payroll_empty', 'There is nothing to post: the run has no earnings. Enter the pay before approving.');
      const credit = (accountId: string | null, amount: string, description: string): PostingLineInput[] => (isPositive(amount) && accountId ? [{ accountId, credit: amount, description }] : []);
      const plus = (x: string, y: string) => toAmountString(dec(x).plus(dec(y)));
      const lines: PostingLineInput[] = [
        { accountId: t.expenseAccountId, debit: t.grossTotal, description: 'Gross pay' },
        ...(isPositive(s.employer) && a.employer ? [{ accountId: a.employer, debit: s.employer, description: 'Employer PF and ESI contributions' }] : []),
        ...credit(t.payableAccountId, t.netTotal, 'Net pay payable'),
        ...credit(a.pf, plus(s.pfEmployee, s.pfEmployer), 'PF payable (employee and employer shares)'),
        ...credit(a.esi, plus(s.esiEmployee, s.esiEmployer), 'ESI payable (employee and employer shares)'),
        ...credit(a.pt, s.professionalTax, 'Professional tax withheld'),
        ...credit(a.tds, s.tds, 'TDS on salary withheld'),
        ...credit(t.deductionsAccountId, s.otherDeductions, 'Deductions withheld'),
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
    const [employees, accounts, statutory] = await Promise.all([
      this.employees.activeWithComponents(ctx.db, ctx.organisationId, MAX_EMPLOYEES),
      accountService.list(ctx, { isActive: true }),
      statutoryService.state(ctx.db, ctx.organisationId),
    ]);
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
        components: e.salaryComponents.map((c) => ({ kind: c.kind, name: c.name, amount: money(c.amount), position: c.position, pfWage: c.pfWage })),
      })),
      accounts: { expense: expense.map(option), liability: liability.map(option), payment: payment.map(option) },
      suggested: {
        expenseAccountId: expense.find((a) => a.name.trim().toLowerCase() === SALARY_EXPENSE_NAME)?.id ?? null,
        payableAccountId,
        deductionsAccountId,
      },
      statutory: {
        pfEnabled: statutory.config.pf.enabled,
        esiEnabled: statutory.config.esi.enabled,
        ptEnabled: statutory.config.pt.enabled,
        tdsEnabled: statutory.config.tds.enabled,
        anyEnabled: anyStatutoryEnabled(statutory.config),
        settingsVersion: statutory.version,
        notice: STATUTORY_NOTICE,
        rounding: STATUTORY_ROUNDING,
      },
    };
  }

  /**
   * The statutory side of a run for display: what it was calculated with,
   * whether that still matches the settings, totals per kind and the accounts.
   */
  async statutoryView(ctx: Pick<TxContext, 'db' | 'organisationId'>, r: PayrollRunFull) {
    const state = await statutoryService.state(ctx.db, ctx.organisationId);
    const snapshot = parseSnapshot(r.statutorySnapshot);
    const ref = async (id: string | null | undefined) => {
      if (!id) return null;
      try {
        const a = await accountService.get(ctx.db, ctx.organisationId, id);
        return { id: a.id, name: a.name, code: a.code };
      } catch (err) {
        if (err instanceof AppError && err.status === 404) return null;
        throw err;
      }
    };
    const [pfPayable, esiPayable, ptPayable, tdsPayable, employerContribution] = await Promise.all([
      ref(snapshot?.pf.payableAccountId), ref(snapshot?.esi.payableAccountId), ref(snapshot?.pt.payableAccountId), ref(snapshot?.tds.payableAccountId), ref(snapshot?.employerContributionAccountId),
    ]);
    let pfEmployee: Decimal = ZERO;
    let esiEmployee: Decimal = ZERO;
    let pt: Decimal = ZERO;
    let tds: Decimal = ZERO;
    let other: Decimal = ZERO;
    let pfEmployer: Decimal = ZERO;
    let esiEmployer: Decimal = ZERO;
    for (const l of r.lines) {
      pfEmployer = pfEmployer.plus(dec(money(l.employerPf)));
      esiEmployer = esiEmployer.plus(dec(money(l.employerEsi)));
      for (const c of l.components) {
        if (c.kind !== 'deduction') continue;
        const v = dec(money(c.amount));
        if (c.statutoryCode === 'pf_employee') pfEmployee = pfEmployee.plus(v);
        else if (c.statutoryCode === 'esi_employee') esiEmployee = esiEmployee.plus(v);
        else if (c.statutoryCode === 'professional_tax') pt = pt.plus(v);
        else if (c.statutoryCode === 'tds') tds = tds.plus(v);
        else other = other.plus(v);
      }
    }
    const amt = (v: Decimal) => toAmountString(v);
    return {
      notice: STATUTORY_NOTICE,
      rounding: STATUTORY_ROUNDING,
      calculated: snapshot !== null,
      anyEnabled: snapshot?.anyEnabled ?? false,
      settingsVersion: snapshot?.settingsVersion ?? null,
      calculatedAt: snapshot?.calculatedAt ?? null,
      currentSettingsVersion: state.version,
      upToDate: snapshotIsCurrent(snapshot, state),
      settings: snapshot
        ? {
            pfEnabled: snapshot.pf.enabled, pfEmployeeRate: snapshot.pf.employeeRate, pfEmployerRate: snapshot.pf.employerRate, pfWageCeiling: snapshot.pf.wageCeiling,
            esiEnabled: snapshot.esi.enabled, esiEmployeeRate: snapshot.esi.employeeRate, esiEmployerRate: snapshot.esi.employerRate, esiWageLimit: snapshot.esi.wageLimit,
            ptEnabled: snapshot.pt.enabled, tdsEnabled: snapshot.tds.enabled,
          }
        : null,
      totals: {
        pfEmployee: amt(pfEmployee), pfEmployer: amt(pfEmployer), esiEmployee: amt(esiEmployee), esiEmployer: amt(esiEmployer),
        professionalTax: amt(pt), tds: amt(tds), otherDeductions: amt(other), employerContributions: amt(pfEmployer.plus(esiEmployer)),
      },
      accounts: { pfPayable, esiPayable, ptPayable, tdsPayable, employerContribution },
      lines: new Map((snapshot?.lines ?? []).map((l) => [l.employeeId, l])),
    };
  }

  // ---- internals ----------------------------------------------------------------

  /** The stored header of a run as input. */
  private headerInput(r: PayrollRunFull): Omit<RunInput, 'lines'> {
    return {
      periodStart: fromDbDate(r.periodStart), periodEnd: fromDbDate(r.periodEnd), payDate: fromDbDate(r.payDate),
      expenseAccountId: r.expenseAccountId, payableAccountId: r.payableAccountId, deductionsAccountId: r.deductionsAccountId, notes: r.notes,
    };
  }

  /** The user's own rows of each line (statutory rows left out: they are worked out again). */
  private ownLines(r: PayrollRunFull): RunLineInput[] {
    return r.lines.map((l) => ({
      employeeId: l.employeeId,
      components: l.components.filter((c) => c.statutoryCode === null).map((c) => ({ kind: c.kind, name: c.name, amount: money(c.amount), pfWage: c.pfWage })),
    }));
  }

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

  /**
   * Validates the run (accounts, employees, amounts, overlapping periods) and
   * computes every total on the server. In calculate mode the statutory rows
   * are worked out from the settings; in keep mode the stored ones are used.
   */
  private async prepare(ctx: TxContext, input: RunInput, runId: string | null, statutory: StatutoryMode): Promise<Prepared> {
    if (input.periodEnd < input.periodStart) throw businessRule('invalid_period', 'The period cannot end before it starts.', { field: 'periodEnd' });
    await requirePayrollAccount(ctx, input.expenseAccountId, 'expense', 'Salary expense account', 'expenseAccountId');
    await requirePayrollAccount(ctx, input.payableAccountId, 'liability', 'Net pay payable account', 'payableAccountId');
    const deductionsAccountId = input.deductionsAccountId ?? null;
    if (deductionsAccountId) {
      if (deductionsAccountId === input.payableAccountId) {
        throw businessRule('deductions_account_same_as_payable', 'Use a separate liability account for deductions, so net pay owed and deductions withheld stay apart.', { field: 'deductionsAccountId' });
      }
      await requirePayrollAccount(ctx, deductionsAccountId, 'liability', 'Deductions payable account', 'deductionsAccountId');
    }

    const ids = input.lines.map((l) => l.employeeId);
    const seen = new Set<string>();
    for (const [i, id] of ids.entries()) {
      if (seen.has(id)) throw businessRule('duplicate_employee', `Line ${String(i + 1)}: this employee is already on the run.`, { field: `lines.${String(i)}.employeeId` });
      seen.add(id);
    }
    // Share locks: none of these employees can be deactivated or deleted until this transaction ends.
    const found = new Map((await this.employees.lockForPayroll(ctx.db, ctx.organisationId, ids)).map((e) => [e.id, e]));
    const periodEndMonth = Number(input.periodEnd.slice(5, 7));
    const sums = { pf_employee: ZERO, esi_employee: ZERO, professional_tax: ZERO, tds: ZERO, other: ZERO, employerPf: ZERO, employerEsi: ZERO } as Record<StatutoryCode | 'other' | 'employerPf' | 'employerEsi', Decimal>;
    const snapshotLines: StatutorySnapshotLine[] = [];
    const lines: PayrollLineRow[] = [];
    for (const [i, l] of input.lines.entries()) {
      const field = `lines.${String(i)}`;
      const e = found.get(l.employeeId);
      if (!e) throw businessRule('employee_unknown', `Line ${String(i + 1)}: the employee does not exist.`, { field: `${field}.employeeId` });
      const name = employeeDisplayName(e);
      if (e.status !== 'active') throw businessRule('employee_inactive', `${name} (${e.employeeNumber}) is inactive. Reactivate the employee or remove them from the run.`, { field: `${field}.employeeId`, employeeId: e.id });

      let components: PayrollLineRow['components'];
      let employerPf = '0.00';
      let employerEsi = '0.00';
      if (statutory.mode === 'calculate') {
        // The user's rows as typed; earlier statutory rows (if sent back) are dropped and worked out again.
        const own: PayrollLineRow['components'] = l.components
          .filter((c) => !c.statutoryCode)
          .map((c, p) => ({ kind: c.kind, name: componentName(c.name), amount: c.amount, position: p, pfWage: c.kind === 'earning' && c.pfWage === true, statutoryCode: null }));
        const result = calculateStatutory(own, e, statutory.state.config, periodEndMonth);
        components = [
          ...own,
          ...result.deductions.map((d, k) => ({ kind: 'deduction' as const, name: d.name, amount: d.amount, position: own.length + k, pfWage: false, statutoryCode: d.code })),
        ];
        employerPf = result.employerPf;
        employerEsi = result.employerEsi;
        snapshotLines.push({
          employeeId: e.id, pfWages: result.pfWages, pfWagesCounted: result.pfWagesCounted, esiWages: result.esiWages, ptStateCode: result.ptStateCode, warnings: result.warnings, notes: result.notes,
        });
      } else {
        components = l.components.map((c, p) => ({
          kind: c.kind, name: componentName(c.name), amount: c.amount, position: p, pfWage: c.kind === 'earning' && c.pfWage === true, statutoryCode: c.statutoryCode ?? null,
        }));
        employerPf = l.employerPf ?? '0.00';
        employerEsi = l.employerEsi ?? '0.00';
      }

      const totals = payTotals(components);
      if (isNegative(totals.net)) {
        const statutoryPart = components.filter((c) => c.statutoryCode).reduce<Decimal>((a, c) => a.plus(dec(c.amount)), ZERO);
        throw businessRule(
          'net_pay_negative',
          `${name}: deductions of ₹${totals.deductions}${statutoryPart.gt(0) ? ` (including ₹${toAmountString(statutoryPart)} calculated from the statutory settings)` : ''} are more than earnings of ₹${totals.gross}; net pay cannot be negative.`,
          { field, employeeId: e.id },
        );
      }
      for (const c of components) {
        if (c.kind !== 'deduction') continue;
        const key = c.statutoryCode ?? 'other';
        sums[key] = sums[key].plus(dec(c.amount));
      }
      sums.employerPf = sums.employerPf.plus(dec(employerPf));
      sums.employerEsi = sums.employerEsi.plus(dec(employerEsi));
      lines.push({ employeeId: l.employeeId, lineNumber: i + 1, grossAmount: totals.gross, deductions: totals.deductions, netAmount: totals.net, employerPf, employerEsi, components });
    }
    const t = runTotals(lines.map((l) => ({ gross: l.grossAmount, deductions: l.deductions, net: l.netAmount })));
    // The run's deductions account takes the typed deductions only; statutory ones go to the settings' accounts.
    if (sums.other.gt(0) && !deductionsAccountId) {
      throw businessRule('deductions_account_required', 'Choose the liability account the deductions are credited to.', { field: 'deductionsAccountId' });
    }

    const source = statutory.mode === 'calculate'
      ? {
          pf: statutory.state.accounts.pfPayableAccountId, esi: statutory.state.accounts.esiPayableAccountId, pt: statutory.state.accounts.ptPayableAccountId,
          tds: statutory.state.accounts.tdsPayableAccountId, employer: statutory.state.accounts.employerContributionAccountId,
        }
      : {
          pf: statutory.snapshot?.pf.payableAccountId ?? null, esi: statutory.snapshot?.esi.payableAccountId ?? null, pt: statutory.snapshot?.pt.payableAccountId ?? null,
          tds: statutory.snapshot?.tds.payableAccountId ?? null, employer: statutory.snapshot?.employerContributionAccountId ?? null,
        };
    const accounts: StatutoryAccountsUsed = { pf: null, esi: null, pt: null, tds: null, employer: null };
    const employerTotal = sums.employerPf.plus(sums.employerEsi);
    const needs: [keyof StatutoryAccountsUsed, Decimal, 'statutory_liability' | 'expense', string][] = [
      ['pf', sums.pf_employee.plus(sums.employerPf), 'statutory_liability', 'PF payable account'],
      ['esi', sums.esi_employee.plus(sums.employerEsi), 'statutory_liability', 'ESI payable account'],
      ['pt', sums.professional_tax, 'statutory_liability', 'Professional tax payable account'],
      ['tds', sums.tds, 'statutory_liability', 'TDS payable account'],
      ['employer', employerTotal, 'expense', 'Employer contribution account'],
    ];
    for (const [key, amount, kind, label] of needs) {
      if (!amount.gt(0)) continue;
      const id = source[key];
      if (!id) throw businessRule('statutory_account_missing', `${label}: none is set in the payroll settings. Choose it under Payroll settings → Statutory deductions.`, { field: 'statutory' });
      await requirePayrollAccount(ctx, id, kind, `${label} (payroll settings)`, 'statutory');
      if (id === input.payableAccountId) {
        throw businessRule('statutory_account_same_as_payable', `The ${label} of the payroll settings is also this run's net pay payable account. Use a separate account for net pay.`, { field: 'payableAccountId' });
      }
      accounts[key] = id;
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

    const amt = (v: Decimal) => toAmountString(v);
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
        employerContributionsTotal: amt(employerTotal),
        notes: input.notes ?? null,
      },
      snapshot: statutory.mode === 'calculate' ? statutoryService.snapshotOf(statutory.state, snapshotLines) : null,
      statutory: {
        pfEmployee: amt(sums.pf_employee), pfEmployer: amt(sums.employerPf), esiEmployee: amt(sums.esi_employee), esiEmployer: amt(sums.employerEsi),
        professionalTax: amt(sums.professional_tax), tds: amt(sums.tds), otherDeductions: amt(sums.other), employer: amt(employerTotal),
      },
      accounts,
      lines,
    };
  }

  /** Run-level figures only (never one employee's pay). */
  private auditTotals(r: PayrollRunFull) {
    return {
      payrollNumber: r.payrollNumber, periodStart: fromDbDate(r.periodStart), periodEnd: fromDbDate(r.periodEnd), payDate: fromDbDate(r.payDate),
      employeeCount: r.lines.length, grossTotal: money(r.grossTotal), deductionsTotal: money(r.deductionsTotal), netTotal: money(r.netTotal),
      employerContributionsTotal: money(r.employerContributionsTotal),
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
