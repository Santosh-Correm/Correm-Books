/**
 * Budget periods and budget-versus-actual arithmetic (pure: no database).
 *
 * A budget covers one financial year that starts on the first day of a month
 * (the organisation's financial-year start month when the budget was made).
 * Periods are 0-based: monthly = 12 periods (0 = first month of the year),
 * quarterly = 4, half-yearly = 2 (H1 = first six months), yearly = 1.
 * A budget may hold income and expense accounts and, like Zoho Books'
 * "Asset, Liability and Equity accounts" option, balance-sheet accounts.
 * Actual figures come from the ledger as the net movement of the period in the
 * account's normal direction (income, liabilities, equity: credits − debits;
 * expenses, assets: debits − credits) — for balance-sheet accounts too, the
 * movement in the period, not the closing balance; variance = actual − budget.
 * Accounts are listed like Zoho Books: the income section (income, other
 * income), the expense section (cost of goods sold, expenses, other expenses),
 * then assets, liabilities and equity, each by account code, then name. Net
 * profit (income − expenses) uses the profit-and-loss sections only.
 */
import { ZERO, roundTo, toAmountString, type Decimal } from '../../../common/money/money.js';
import { financialYearOf } from '../../../common/utils/dates.js';

export type BudgetPeriodKind = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';

export const BUDGET_PERIODS = ['monthly', 'quarterly', 'half_yearly', 'yearly'] as const satisfies readonly BudgetPeriodKind[];

/** Number of periods in a budget year. */
export const PERIOD_COUNT: Readonly<Record<BudgetPeriodKind, number>> = { monthly: 12, quarterly: 4, half_yearly: 2, yearly: 1 };

const MONTHS_PER_PERIOD: Readonly<Record<BudgetPeriodKind, number>> = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };

/** What one period is called in messages ("one amount for each month"). */
export const PERIOD_UNIT: Readonly<Record<BudgetPeriodKind, string>> = { monthly: 'month', quarterly: 'quarter', half_yearly: 'half-year', yearly: 'year' };

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

export interface BudgetYear {
  /** Calendar year in which the financial year starts (2026 for "2026-27"). */
  startYear: number;
  /** "2026-27" (or "2026" when the year starts in January). */
  label: string;
  start: string;
  end: string;
}

export interface BudgetPeriodRange {
  index: number;
  /** Short column label: "Apr 2026", "Q1 (Apr–Jun 2026)", "Apr 2026 – Sep 2026", "FY 2026-27". */
  label: string;
  /** Spelled out for assistive technology: "April 2026", "Quarter 1, April to June 2026", "First half, April to September 2026". */
  title: string;
  start: string;
  end: string;
}

interface YearMonth {
  year: number;
  /** 1-12 */
  month: number;
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const ymd = (ym: YearMonth, day: number) => `${String(ym.year).padStart(4, '0')}-${pad2(ym.month)}-${pad2(day)}`;

function parseMonthStart(date: string): YearMonth {
  const m = /^(\d{4})-(\d{2})-01$/.exec(date);
  if (!m) throw new Error(`a budget year starts on the first day of a month (got ${date})`);
  const month = Number(m[2]);
  if (month < 1 || month > 12) throw new Error(`invalid month in ${date}`);
  return { year: Number(m[1]), month };
}

function addMonths(ym: YearMonth, n: number): YearMonth {
  const zeroBased = ym.year * 12 + (ym.month - 1) + n;
  return { year: Math.floor(zeroBased / 12), month: (zeroBased % 12) + 1 };
}

function lastDayOfMonth(ym: YearMonth): number {
  return new Date(Date.UTC(ym.year, ym.month, 0)).getUTCDate();
}

/** First day of the financial year that starts in `startYear`, for a year starting in `startMonth` (1-12; India: 4). */
export function fiscalYearStartDate(startYear: number, startMonth: number): string {
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) throw new Error('startMonth must be 1-12');
  if (!Number.isInteger(startYear) || startYear < 1 || startYear > 9998) throw new Error('startYear out of range');
  return ymd({ year: startYear, month: startMonth }, 1);
}

/** The financial year that starts on `start` (YYYY-MM-01). */
export function budgetYear(start: string): BudgetYear {
  const s = parseMonthStart(start);
  const fy = financialYearOf(start, s.month);
  return { startYear: s.year, label: fy.label, start: fy.start, end: fy.end };
}

/** The same financial year one year earlier (the basis of "prefill from last year's actuals"). */
export function previousYearStart(start: string): string {
  const s = parseMonthStart(start);
  return ymd({ year: s.year - 1, month: s.month }, 1);
}

/** The periods of a budget year, in order, with their first and last day. */
export function budgetPeriods(start: string, period: BudgetPeriodKind): BudgetPeriodRange[] {
  const first = parseMonthStart(start);
  const step = MONTHS_PER_PERIOD[period];
  const fyLabel = budgetYear(start).label;
  return Array.from({ length: PERIOD_COUNT[period] }, (_, index) => {
    const from = addMonths(first, index * step);
    const to = addMonths(first, index * step + step - 1);
    const range = { index, start: ymd(from, 1), end: ymd(to, lastDayOfMonth(to)) };
    const fromShort = SHORT_MONTHS[from.month - 1] ?? '';
    const toShort = SHORT_MONTHS[to.month - 1] ?? '';
    const fromLong = LONG_MONTHS[from.month - 1] ?? '';
    const toLong = LONG_MONTHS[to.month - 1] ?? '';
    if (period === 'monthly') return { ...range, label: `${fromShort} ${String(from.year)}`, title: `${fromLong} ${String(from.year)}` };
    if (period === 'yearly') return { ...range, label: `FY ${fyLabel}`, title: `Financial year ${fyLabel}` };
    const sameYear = from.year === to.year;
    if (period === 'half_yearly') {
      return {
        ...range,
        label: `${fromShort} ${String(from.year)} – ${toShort} ${String(to.year)}`,
        title: `${index === 0 ? 'First' : 'Second'} half, ${fromLong}${sameYear ? '' : ` ${String(from.year)}`} to ${toLong} ${String(to.year)}`,
      };
    }
    const q = `Q${String(index + 1)}`;
    return {
      ...range,
      label: sameYear ? `${q} (${fromShort}–${toShort} ${String(to.year)})` : `${q} (${fromShort} ${String(from.year)}–${toShort} ${String(to.year)})`,
      title: `Quarter ${String(index + 1)}, ${fromLong}${sameYear ? '' : ` ${String(from.year)}`} to ${toLong} ${String(to.year)}`,
    };
  });
}

/** Period of the year (starting on `start`) that contains the month beginning on `monthStart`; null when outside the year. */
export function periodIndexOfMonth(start: string, monthStart: string, period: BudgetPeriodKind): number | null {
  const s = parseMonthStart(start);
  const m = parseMonthStart(monthStart);
  const diff = (m.year - s.year) * 12 + (m.month - s.month);
  if (diff < 0 || diff >= 12) return null;
  return Math.floor(diff / MONTHS_PER_PERIOD[period]);
}

export interface MonthlyAmount {
  accountId: string;
  /** First day of the month, YYYY-MM-01. */
  month: string;
  /** Net movement of the month in the account's normal direction. */
  amount: Decimal;
}

/** Adds monthly movements up into the budget's periods: account → one amount per period (zero when nothing was posted). */
export function sumIntoPeriods(rows: readonly MonthlyAmount[], start: string, period: BudgetPeriodKind): Map<string, Decimal[]> {
  const out = new Map<string, Decimal[]>();
  for (const r of rows) {
    const i = periodIndexOfMonth(start, r.month, period);
    if (i === null) continue;
    let amounts = out.get(r.accountId);
    if (!amounts) {
      amounts = Array.from({ length: PERIOD_COUNT[period] }, () => ZERO);
      out.set(r.accountId, amounts);
    }
    amounts[i] = (amounts[i] ?? ZERO).plus(r.amount);
  }
  return out;
}

/**
 * Prefill amounts from actual movements, optionally adjusted by a percentage
 * ("10" = 10 % more, "-5" = 5 % less): actual × (100 + adjust) ÷ 100, rounded
 * half-up to 2 decimals, never negative (a budget amount cannot be below zero).
 */
export function prefillAmounts(actuals: readonly Decimal[] | undefined, count: number, adjustPercent: Decimal = ZERO): string[] {
  const factor = adjustPercent.plus(100).dividedBy(100);
  return Array.from({ length: count }, (_, i) => {
    const a = roundTo((actuals?.[i] ?? ZERO).times(factor), 2);
    return toAmountString(a.isNegative() ? ZERO : a);
  });
}

export interface VarianceCell {
  budget: string;
  actual: string;
  /** actual − budget */
  variance: string;
  /** variance ÷ |budget| × 100, 2 decimals; null when the budget is zero. */
  variancePercent: string | null;
}

/** Budget, actual and variance of one cell. Both figures are taken at 2 decimals first, so the three always agree. */
export function varianceOf(budget: Decimal, actual: Decimal): VarianceCell {
  const b = roundTo(budget, 2);
  const a = roundTo(actual, 2);
  const v = a.minus(b);
  return {
    budget: toAmountString(b),
    actual: toAmountString(a),
    variance: toAmountString(v),
    variancePercent: b.isZero() ? null : toAmountString(v.dividedBy(b.abs()).times(100), 2),
  };
}

export type BudgetSection = 'income' | 'expense' | 'asset' | 'liability' | 'equity';

/** Sections in report order: profit and loss first, then the balance sheet. */
export const BUDGET_SECTIONS = ['income', 'expense', 'asset', 'liability', 'equity'] as const satisfies readonly BudgetSection[];

export interface ComparisonAccountInput {
  accountId: string;
  section: BudgetSection;
  /** One amount per period of the year. */
  budget: readonly Decimal[];
  actual: readonly Decimal[];
}

export interface ComparisonRow {
  /** Periods 0..through. */
  periods: VarianceCell[];
  /** Sum of the included periods. */
  total: VarianceCell;
}

export interface BudgetComparison {
  accounts: (ComparisonRow & { accountId: string; section: BudgetSection })[];
  /** Per section, plus net profit (income − expenses; profit-and-loss sections only). */
  totals: Record<BudgetSection, ComparisonRow> & { net: ComparisonRow };
}

const at = (xs: readonly Decimal[], i: number) => xs[i] ?? ZERO;
const sumOf = (xs: readonly Decimal[]) => xs.reduce<Decimal>((s, x) => s.plus(x), ZERO);

function row(budget: readonly Decimal[], actual: readonly Decimal[], n: number): ComparisonRow {
  const b = Array.from({ length: n }, (_, i) => roundTo(at(budget, i), 2));
  const a = Array.from({ length: n }, (_, i) => roundTo(at(actual, i), 2));
  return { periods: b.map((x, i) => varianceOf(x, at(a, i))), total: varianceOf(sumOf(b), sumOf(a)) };
}

/**
 * Budget versus actuals for periods 0..through: per account, per period and
 * for the included periods together; totals of every section (income,
 * expenses, assets, liabilities, equity) and net profit (income − expenses —
 * balance-sheet accounts never enter it).
 */
export function compareBudget(accounts: readonly ComparisonAccountInput[], through: number): BudgetComparison {
  const n = through + 1;
  const sectionSum = (section: BudgetSection, pick: (a: ComparisonAccountInput) => readonly Decimal[]) =>
    Array.from({ length: n }, (_, i) => sumOf(accounts.filter((a) => a.section === section).map((a) => roundTo(at(pick(a), i), 2))));
  const sectionRow = (section: BudgetSection) => row(sectionSum(section, (a) => a.budget), sectionSum(section, (a) => a.actual), n);
  const incomeBudget = sectionSum('income', (a) => a.budget);
  const incomeActual = sectionSum('income', (a) => a.actual);
  const expenseBudget = sectionSum('expense', (a) => a.budget);
  const expenseActual = sectionSum('expense', (a) => a.actual);
  const netBudget = incomeBudget.map((x, i) => x.minus(at(expenseBudget, i)));
  const netActual = incomeActual.map((x, i) => x.minus(at(expenseActual, i)));
  return {
    accounts: accounts.map((a) => ({ accountId: a.accountId, section: a.section, ...row(a.budget, a.actual, n) })),
    totals: {
      income: row(incomeBudget, incomeActual, n),
      expense: row(expenseBudget, expenseActual, n),
      asset: sectionRow('asset'),
      liability: sectionRow('liability'),
      equity: sectionRow('equity'),
      net: row(netBudget, netActual, n),
    },
  };
}

/** Which section an account of this type belongs to (the section is the account type). */
export function sectionOf(type: 'income' | 'expense' | 'asset' | 'liability' | 'equity'): BudgetSection {
  return type;
}

const SECTION_ORDER: Readonly<Record<string, number>> = { income: 0, expense: 1, asset: 2, liability: 3, equity: 4 };
const orderOf = (type: string) => SECTION_ORDER[type] ?? BUDGET_SECTIONS.length;

/**
 * Order of accounts on a budget (as Zoho Books lists them): the income section
 * (income, other income), the expense section (cost of goods sold, expenses,
 * other expenses), then assets, liabilities and equity; within a section by
 * account code (accounts without a code last), then by name.
 */
export function compareBudgetAccounts(a: { code: string | null; name: string; type: string }, b: { code: string | null; name: string; type: string }): number {
  return (
    orderOf(a.type) - orderOf(b.type) ||
    (a.code === null ? 1 : 0) - (b.code === null ? 1 : 0) ||
    (a.code ?? '').localeCompare(b.code ?? '', 'en', { numeric: true }) ||
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
  );
}
