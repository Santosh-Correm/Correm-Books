import { businessRule, notFound, validationFailed, type ErrorDetail } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { Decimal, ZERO, toAmountString } from '../../../common/money/money.js';
import { financialYearOf } from '../../../common/utils/dates.js';
import { fromDbDate, money, nameKey, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import type { Budget, BudgetPeriod } from '../../../generated/tenant/client.js';
import { auditService, diffFields } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import {
  BUDGET_SECTIONS,
  PERIOD_COUNT,
  PERIOD_UNIT,
  budgetPeriods,
  budgetYear,
  compareBudget,
  compareBudgetAccounts,
  fiscalYearStartDate,
  prefillAmounts,
  previousYearStart,
  sectionOf,
  sumIntoPeriods,
  type BudgetComparison,
  type BudgetSection,
  type BudgetPeriodRange,
  type BudgetYear,
} from '../domain/budgets.js';
import { AccountRepository } from '../repositories/account.repository.js';
import { BudgetRepository, type BudgetAccountRef, type BudgetFull } from '../repositories/budget.repository.js';
import { LedgerRepository } from '../repositories/ledger.repository.js';
import type { BudgetCreateInput, BudgetLineInput, BudgetUpdateInput } from '../validators/budget.schema.js';
import { normalBalance } from './ledger.service.js';

registerUniqueConstraint('budgets_name_key', 'A budget with this name already exists.', 'name');

export interface BudgetSectionTotals {
  periods: string[];
  total: string;
}

export interface BudgetLineView {
  account: BudgetAccountRef;
  amounts: string[];
  total: string;
}

export interface BudgetView {
  budget: Budget;
  year: BudgetYear;
  periods: BudgetPeriodRange[];
  lines: BudgetLineView[];
  /** Per section, plus net profit (income − expenses). */
  totals: Record<BudgetSection, BudgetSectionTotals> & { net: BudgetSectionTotals };
}

export interface BudgetSummary {
  budget: Budget;
  year: BudgetYear;
  accountCount: number;
  incomeTotal: string;
  expenseTotal: string;
  netTotal: string;
  assetTotal: string;
  liabilityTotal: string;
  equityTotal: string;
}

export interface BudgetVsActuals {
  budget: Budget;
  year: BudgetYear;
  periods: BudgetPeriodRange[];
  through: number;
  accounts: BudgetAccountRef[];
  comparison: BudgetComparison;
}

export interface BudgetPrefill {
  year: BudgetYear;
  sourceYear: BudgetYear;
  period: BudgetPeriod;
  periods: BudgetPeriodRange[];
  /** Percentage applied to the actuals, e.g. "10.00". */
  adjustPercent: string;
  lines: { account: BudgetAccountRef; amounts: string[] }[];
}

type LineRow = { organisationId: number; accountId: string; periodIndex: number; amount: string };

/** Every account type can be budgeted: income and expenses, and (Zoho's optional section) assets, liabilities and equity. */
const BUDGET_TYPES: ReadonlySet<string> = new Set<string>(BUDGET_SECTIONS);

const dec = (v: { toString(): string }) => new Decimal(v.toString());

/**
 * Module 5 — budgets: planned amounts for income and expense accounts and,
 * optionally, asset, liability and equity accounts over a financial year, per
 * month, quarter, half-year or the whole year, and Budget vs Actuals from the
 * ledger (period movements). Budgets never post anything.
 */
export class BudgetService {
  constructor(
    private readonly repo = new BudgetRepository(),
    private readonly accounts = new AccountRepository(),
    private readonly ledger = new LedgerRepository(),
  ) {}

  /** The organisation's financial years a budget can be made for (three before the current one to two after). */
  async fiscalYears(ctx: ServiceContext): Promise<{ fiscalYearStartMonth: number; current: BudgetYear; years: BudgetYear[] }> {
    const month = (await settingsService.get(ctx.db, ctx.organisationId)).fiscalYearStartMonth;
    const current = budgetYear(financialYearOf(todayIst(), month).start);
    const years = Array.from({ length: 6 }, (_, i) => budgetYear(fiscalYearStartDate(current.startYear - 3 + i, month)));
    return { fiscalYearStartMonth: month, current, years };
  }

  async list(ctx: ServiceContext, f: { fiscalYear?: number | undefined }): Promise<BudgetSummary[]> {
    const rows = await this.repo.list(ctx.db, ctx.organisationId, { startYear: f.fiscalYear });
    const sums = await this.repo.summaries(ctx.db, ctx.organisationId, rows.map((r) => r.id));
    return rows.map((budget) => {
      const mine = sums.filter((s) => s.budgetId === budget.id);
      const totalOf = (type: BudgetSection) => mine.filter((s) => s.type === type).reduce<Decimal>((t, s) => t.plus(dec(s.total)), ZERO);
      const income = totalOf('income');
      const expense = totalOf('expense');
      return {
        budget,
        year: budgetYear(fromDbDate(budget.fiscalYearStart)),
        accountCount: mine.reduce((n, s) => n + Number(s.accounts), 0),
        incomeTotal: toAmountString(income),
        expenseTotal: toAmountString(expense),
        netTotal: toAmountString(income.minus(expense)),
        assetTotal: toAmountString(totalOf('asset')),
        liabilityTotal: toAmountString(totalOf('liability')),
        equityTotal: toAmountString(totalOf('equity')),
      };
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<BudgetView> {
    const b = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!b) throw notFound('Budget');
    return this.view(b);
  }

  async create(ctx: ServiceContext, input: BudgetCreateInput): Promise<BudgetView> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const month = (await settingsService.get(tx, ctx.organisationId)).fiscalYearStartMonth;
      const start = fiscalYearStartDate(input.fiscalYear, month);
      const lines = await this.prepareLines(txc, input.period, input.lines, new Set());
      const id = await this.repo.create(
        tx,
        { organisationId: ctx.organisationId, name: input.name, nameKey: nameKey(input.name), fiscalYearStart: toDbDate(start), period: input.period, notes: input.notes || null },
        lines,
      );
      const view = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'budget.created',
        entityType: 'budget',
        entityId: id,
        metadata: {
          name: view.budget.name,
          fiscalYear: view.year.label,
          period: view.budget.period,
          accounts: view.lines.length,
          income: view.totals.income.total,
          expense: view.totals.expense.total,
          asset: view.totals.asset.total,
          liability: view.totals.liability.total,
          equity: view.totals.equity.total,
        },
      });
      return view;
    });
  }

  /**
   * Changes a budget. Lines, when sent, replace all lines. Changing the period
   * needs the lines again (one amount per new period): amounts are never
   * reshaped on the server.
   */
  async update(ctx: ServiceContext, id: string, input: BudgetUpdateInput): Promise<BudgetView> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      const beforeView = this.view(before);
      const period = input.period ?? before.period;
      if (period !== before.period && !input.lines) {
        throw businessRule('budget_lines_required', `Changing the period to ${period} needs the amounts again: send the lines with one amount for each ${PERIOD_UNIT[period]}.`);
      }
      let fiscalYearStart: Date | undefined;
      if (input.fiscalYear !== undefined && input.fiscalYear !== beforeView.year.startYear) {
        const month = (await settingsService.get(tx, ctx.organisationId)).fiscalYearStartMonth;
        fiscalYearStart = toDbDate(fiscalYearStartDate(input.fiscalYear, month));
      }
      const lines = input.lines ? await this.prepareLines(txc, period, input.lines, new Set(before.lines.map((l) => l.accountId))) : null;
      const data = {
        ...(input.name !== undefined ? { name: input.name, nameKey: nameKey(input.name) } : {}),
        ...(fiscalYearStart ? { fiscalYearStart } : {}),
        ...(input.period !== undefined ? { period: input.period } : {}),
        ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
      };
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, data), true, 'Budget');
      if (lines) await this.repo.replaceLines(tx, ctx.organisationId, id, lines);
      const after = await this.get(txc, id);
      const snapshot = (v: BudgetView) => ({
        name: v.budget.name,
        fiscalYear: v.year.label,
        period: v.budget.period,
        notes: v.budget.notes,
        accounts: v.lines.length,
        income: v.totals.income.total,
        expense: v.totals.expense.total,
        asset: v.totals.asset.total,
        liability: v.totals.liability.total,
        equity: v.totals.equity.total,
      });
      const changes = diffFields(snapshot(beforeView), snapshot(after), ['name', 'fiscalYear', 'period', 'notes', 'accounts', 'income', 'expense', 'asset', 'liability', 'equity']);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'budget.updated',
        entityType: 'budget',
        entityId: id,
        changes,
        ...(lines ? { metadata: { linesReplaced: true } } : {}),
      });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const b = await this.locked({ ...ctx, db: tx }, id);
      await this.repo.delete(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'budget.deleted',
        entityType: 'budget',
        entityId: id,
        metadata: { name: b.name, fiscalYear: budgetYear(fromDbDate(b.fiscalYearStart)).label, period: b.period },
      });
    });
  }

  /**
   * Budget vs Actuals for periods 0..through (all periods by default). Actual
   * figures come only from the ledger: every posted line dated inside each
   * period, reversals included, in the account's normal direction — for
   * balance-sheet accounts too (their net movement in the period: assets
   * debits − credits, liabilities and equity credits − debits).
   */
  async vsActuals(ctx: ServiceContext, id: string, through?: number): Promise<BudgetVsActuals> {
    const v = await this.get(ctx, id);
    const count = v.periods.length;
    const last = through ?? count - 1;
    if (last > count - 1) {
      throw validationFailed([{ path: 'query.through', message: `This budget has ${String(count)} period${count === 1 ? '' : 's'}: use 0 to ${String(count - 1)}.` }]);
    }
    const accounts = v.lines.map((l) => l.account);
    const actual = await this.actualsByPeriod(ctx.db, ctx.organisationId, v.year.start, v.budget.period, accounts);
    const comparison = compareBudget(
      v.lines.map((l) => ({ accountId: l.account.id, section: sectionOf(l.account.type), budget: l.amounts.map((a) => new Decimal(a)), actual: actual.get(l.account.id) ?? [] })),
      last,
    );
    return { budget: v.budget, year: v.year, periods: v.periods, through: last, accounts, comparison };
  }

  /**
   * "Prefill from actuals": per account and period, the actuals of the
   * financial year before the one given, optionally increased or decreased by
   * a percentage. Nothing is saved.
   */
  async prefill(ctx: ServiceContext, q: { fiscalYear: number; period: BudgetPeriod; accountIds: string[]; adjustPercent?: string | undefined }): Promise<BudgetPrefill> {
    const month = (await settingsService.get(ctx.db, ctx.organisationId)).fiscalYearStartMonth;
    const start = fiscalYearStartDate(q.fiscalYear, month);
    const source = previousYearStart(start);
    const found = new Map((await this.accounts.findMany(ctx.db, ctx.organisationId, q.accountIds, [])).map((a) => [a.id, a]));
    const accounts = q.accountIds.map((id, i) => {
      const a = found.get(id);
      if (!a) throw businessRule('account_unknown', `Account ${String(i + 1)}: the account does not exist.`, { index: i });
      if (!BUDGET_TYPES.has(a.type)) throw businessRule('account_not_allowed', `"${a.name}" cannot be budgeted.`, { index: i });
      return { id: a.id, code: a.code, name: a.name, type: a.type, subtype: a.subtype, isActive: a.isActive };
    });
    const actual = await this.actualsByPeriod(ctx.db, ctx.organisationId, source, q.period, accounts);
    const count = PERIOD_COUNT[q.period];
    const adjust = q.adjustPercent === undefined ? ZERO : new Decimal(q.adjustPercent);
    return {
      year: budgetYear(start),
      sourceYear: budgetYear(source),
      period: q.period,
      periods: budgetPeriods(start, q.period),
      adjustPercent: toAmountString(adjust),
      lines: accounts.map((a) => ({ account: a, amounts: prefillAmounts(actual.get(a.id), count, adjust) })),
    };
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<BudgetFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Budget');
    const b = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!b) throw notFound('Budget');
    return b;
  }

  /** Net movement per account and budget period, in each account's normal direction, from journal lines. */
  private async actualsByPeriod(db: TenantDb, organisationId: number, start: string, period: BudgetPeriod, accounts: readonly BudgetAccountRef[]): Promise<Map<string, Decimal[]>> {
    const year = budgetYear(start);
    const rows = await this.ledger.accountMonthlyTotals(db, organisationId, { accountIds: accounts.map((a) => a.id), from: toDbDate(year.start), to: toDbDate(year.end) });
    const typeOf = new Map(accounts.map((a) => [a.id, a.type]));
    return sumIntoPeriods(
      rows.flatMap((r) => {
        const type = typeOf.get(r.accountId);
        return type ? [{ accountId: r.accountId, month: fromDbDate(r.month), amount: normalBalance(type, dec(r.debit), dec(r.credit)) }] : [];
      }),
      start,
      period,
    );
  }

  /**
   * Checks the lines and turns them into one row per account and period.
   * Each account once; income, expense, asset, liability and equity accounts
   * of any subtype; an inactive account may stay on a budget it is already on
   * but cannot be added.
   */
  private async prepareLines(ctx: TxContext, period: BudgetPeriod, lines: readonly BudgetLineInput[], existing: ReadonlySet<string>): Promise<LineRow[]> {
    const count = PERIOD_COUNT[period];
    const problems: ErrorDetail[] = [];
    const seen = new Set<string>();
    lines.forEach((l, i) => {
      if (l.amounts.length !== count) {
        problems.push({
          path: `lines.${String(i)}.amounts`,
          message: `Enter ${String(count)} amount${count === 1 ? '' : 's'}, one for each ${PERIOD_UNIT[period]} of the budget (${String(l.amounts.length)} sent).`,
          code: 'amount_count',
        });
      }
      if (seen.has(l.accountId)) problems.push({ path: `lines.${String(i)}.accountId`, message: 'This account is already in the budget; each account appears once.', code: 'duplicate' });
      seen.add(l.accountId);
    });
    if (problems.length > 0) throw validationFailed(problems);
    const accounts = new Map((await this.accounts.findMany(ctx.db, ctx.organisationId, [...seen], [])).map((a) => [a.id, a]));
    lines.forEach((l, i) => {
      const a = accounts.get(l.accountId);
      const line = i + 1;
      if (!a) throw businessRule('account_unknown', `Line ${String(line)}: the account does not exist.`, { line });
      if (!BUDGET_TYPES.has(a.type)) throw businessRule('account_not_allowed', `Line ${String(line)}: "${a.name}" cannot be budgeted.`, { line });
      if (!a.isActive && !existing.has(a.id)) throw businessRule('account_inactive', `Line ${String(line)}: account "${a.name}" is inactive and cannot be added to a budget.`, { line });
    });
    return lines.flatMap((l) => l.amounts.map((amount, periodIndex) => ({ organisationId: ctx.organisationId, accountId: l.accountId, periodIndex, amount })));
  }

  /** Lines grouped per account (chart order), with section totals per period. */
  private view(b: BudgetFull): BudgetView {
    const start = fromDbDate(b.fiscalYearStart);
    const periods = budgetPeriods(start, b.period);
    const count = periods.length;
    const grouped = new Map<string, { account: BudgetAccountRef; amounts: Decimal[] }>();
    for (const l of b.lines) {
      if (l.periodIndex >= count) continue;
      let g = grouped.get(l.accountId);
      if (!g) {
        g = { account: l.account, amounts: Array.from({ length: count }, () => ZERO) };
        grouped.set(l.accountId, g);
      }
      g.amounts[l.periodIndex] = dec(l.amount);
    }
    const ordered = [...grouped.values()].sort((x, y) => compareBudgetAccounts(x.account, y.account));
    const sectionSums = (section: BudgetSection) =>
      Array.from({ length: count }, (_, i) => ordered.filter((g) => sectionOf(g.account.type) === section).reduce<Decimal>((t, g) => t.plus(g.amounts[i] ?? ZERO), ZERO));
    const income = sectionSums('income');
    const expense = sectionSums('expense');
    const net = income.map((x, i) => x.minus(expense[i] ?? ZERO));
    const totals = (xs: Decimal[]): BudgetSectionTotals => ({ periods: xs.map((x) => toAmountString(x)), total: toAmountString(xs.reduce<Decimal>((t, x) => t.plus(x), ZERO)) });
    return {
      budget: b,
      year: budgetYear(start),
      periods,
      lines: ordered.map((g) => ({ account: g.account, amounts: g.amounts.map((a) => money(a)), total: toAmountString(g.amounts.reduce<Decimal>((t, a) => t.plus(a), ZERO)) })),
      totals: {
        income: totals(income),
        expense: totals(expense),
        asset: totals(sectionSums('asset')),
        liability: totals(sectionSums('liability')),
        equity: totals(sectionSums('equity')),
        net: totals(net),
      },
    };
  }
}

export const budgetService = new BudgetService();
