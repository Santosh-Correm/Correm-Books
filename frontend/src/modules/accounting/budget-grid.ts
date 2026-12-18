import { Decimal, dec, toAmount } from '@/utils/money';

/**
 * Pure helpers of the budget editor and the Budget vs Actuals view. Every
 * total computed here is a convenience shown while typing; the server stores
 * exactly the amounts sent and computes every reported figure itself.
 */

export type PeriodKind = 'monthly' | 'quarterly' | 'half_yearly' | 'yearly';
/** A budget section is the account type: income and expenses (profit and loss), assets, liabilities and equity (balance sheet). */
export type BudgetSection = 'income' | 'expense' | 'asset' | 'liability' | 'equity';
export type BudgetGroup = 'pnl' | 'balance_sheet';

/** Sections in Zoho's order, with the group they belong to (the form's two checkboxes). */
export const BUDGET_SECTIONS: readonly { key: BudgetSection; label: string; group: BudgetGroup }[] = [
  { key: 'income', label: 'Income', group: 'pnl' },
  { key: 'expense', label: 'Expenses', group: 'pnl' },
  { key: 'asset', label: 'Assets', group: 'balance_sheet' },
  { key: 'liability', label: 'Liabilities', group: 'balance_sheet' },
  { key: 'equity', label: 'Equity', group: 'balance_sheet' },
];

export const groupOf = (section: BudgetSection): BudgetGroup => (section === 'income' || section === 'expense' ? 'pnl' : 'balance_sheet');

/** True when an account type can be budgeted (every chart-of-accounts type can). */
export const isBudgetSection = (type: string): type is BudgetSection => BUDGET_SECTIONS.some((s) => s.key === type);

export const PERIOD_OPTIONS: readonly { value: PeriodKind; label: string; unit: string }[] = [
  { value: 'monthly', label: 'Monthly', unit: 'month' },
  { value: 'quarterly', label: 'Quarterly', unit: 'quarter' },
  { value: 'half_yearly', label: 'Half-yearly', unit: 'half-year' },
  { value: 'yearly', label: 'Yearly', unit: 'year' },
];

export const PERIOD_COUNT: Readonly<Record<PeriodKind, number>> = { monthly: 12, quarterly: 4, half_yearly: 2, yearly: 1 };
const MONTHS_PER_PERIOD: Readonly<Record<PeriodKind, number>> = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };

export function periodLabel(kind: string): string {
  return PERIOD_OPTIONS.find((p) => p.value === kind)?.label ?? kind;
}

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

export interface PeriodColumn {
  index: number;
  label: string;
  title: string;
}

/**
 * Column labels of a budget year that starts on `start` (YYYY-MM-01), for the
 * editor before anything is saved. Same wording as the server's periods.
 */
export function periodColumns(start: string, kind: PeriodKind, yearLabel: string): PeriodColumn[] {
  const m = /^(\d{4})-(\d{2})-01$/.exec(start);
  if (!m) return [];
  const base = Number(m[1]) * 12 + Number(m[2]) - 1;
  const ym = (offset: number) => ({ year: Math.floor((base + offset) / 12), month: ((base + offset) % 12) + 1 });
  const step = MONTHS_PER_PERIOD[kind];
  return Array.from({ length: PERIOD_COUNT[kind] }, (_, index) => {
    const from = ym(index * step);
    const to = ym(index * step + step - 1);
    const fs = SHORT[from.month - 1] ?? '';
    const ts = SHORT[to.month - 1] ?? '';
    const fl = LONG[from.month - 1] ?? '';
    const tl = LONG[to.month - 1] ?? '';
    const sameYear = from.year === to.year;
    if (kind === 'monthly') return { index, label: `${fs} ${String(from.year)}`, title: `${fl} ${String(from.year)}` };
    if (kind === 'yearly') return { index, label: `FY ${yearLabel}`, title: `Financial year ${yearLabel}` };
    if (kind === 'half_yearly') {
      return {
        index,
        label: `${fs} ${String(from.year)} – ${ts} ${String(to.year)}`,
        title: `${index === 0 ? 'First' : 'Second'} half, ${fl}${sameYear ? '' : ` ${String(from.year)}`} to ${tl} ${String(to.year)}`,
      };
    }
    return {
      index,
      label: sameYear ? `Q${String(index + 1)} (${fs}–${ts} ${String(to.year)})` : `Q${String(index + 1)} (${fs} ${String(from.year)}–${ts} ${String(to.year)})`,
      title: `Quarter ${String(index + 1)}, ${fl}${sameYear ? '' : ` ${String(from.year)}`} to ${tl} ${String(to.year)}`,
    };
  });
}

// ---- amounts --------------------------------------------------------------------------------

const AMOUNT = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;

/**
 * A typed amount as the API expects it (non-negative, up to 2 decimals), or
 * null when it is not one. Blank means zero; grouping commas, spaces and the ₹
 * sign are ignored; leading zeros are dropped ("007" → "7").
 */
export function parseAmountInput(raw: string): string | null {
  const s = raw.replace(/[,\s₹]/g, '');
  if (s === '') return '0';
  const n = s.replace(/^0+(?=\d)/, '');
  return AMOUNT.test(n) ? n : null;
}

export function isValidAmountInput(raw: string): boolean {
  return parseAmountInput(raw) !== null;
}

/** Sum of the valid amounts (invalid ones count as zero), 2 decimals. */
export function sumInputs(values: readonly string[]): string {
  return toAmount(values.reduce<Decimal>((t, v) => t.plus(dec(parseAmountInput(v) ?? '0')), new Decimal(0)));
}

export interface GridRow {
  section: BudgetSection;
  amounts: readonly string[];
}

export interface SectionTotals {
  periods: string[];
  total: string;
}

/** Per section, and net profit (income − expenses; balance-sheet sections never enter it). */
export type GridTotals = Record<BudgetSection, SectionTotals> & { net: SectionTotals };

/** Per-period totals of every section and net (income − expenses). */
export function gridTotals(rows: readonly GridRow[], count: number): GridTotals {
  const col = (section: BudgetSection) =>
    Array.from({ length: count }, (_, i) => rows.filter((r) => r.section === section).reduce<Decimal>((t, r) => t.plus(dec(parseAmountInput(r.amounts[i] ?? '') ?? '0')), new Decimal(0)));
  const of = (xs: Decimal[]): SectionTotals => ({ periods: xs.map((x) => toAmount(x)), total: toAmount(xs.reduce((t, x) => t.plus(x), new Decimal(0))) });
  const income = col('income');
  const expense = col('expense');
  return {
    income: of(income),
    expense: of(expense),
    asset: of(col('asset')),
    liability: of(col('liability')),
    equity: of(col('equity')),
    net: of(income.map((x, i) => x.minus(expense[i] ?? 0))),
  };
}

/** The amounts of a row filled with one value. */
export function fillAll(count: number, value: string): string[] {
  return Array.from({ length: count }, () => value);
}

export function blankAmounts(count: number): string[] {
  return fillAll(count, '');
}

export function hasAnyAmount(rows: readonly { amounts: readonly string[] }[]): boolean {
  return rows.some((r) => r.amounts.some((a) => a.trim() !== '' && !dec(parseAmountInput(a) ?? '0').isZero()));
}

/** The section of an account: its type. */
export function sectionOf(type: BudgetSection): BudgetSection {
  return type;
}

const SECTION_ORDER: Readonly<Record<string, number>> = { income: 0, expense: 1, asset: 2, liability: 3, equity: 4 };
const orderOf = (type: string) => SECTION_ORDER[type] ?? BUDGET_SECTIONS.length;

/** Zoho order: income, expenses, assets, liabilities, equity; each by account code (none last), then name. */
export function compareAccounts(a: { code: string | null; name: string; type: string }, b: { code: string | null; name: string; type: string }): number {
  return (
    orderOf(a.type) - orderOf(b.type) ||
    (a.code === null ? 1 : 0) - (b.code === null ? 1 : 0) ||
    (a.code ?? '').localeCompare(b.code ?? '', 'en', { numeric: true }) ||
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })
  );
}

// ---- variance -------------------------------------------------------------------------------

export type VarianceTone = 'favourable' | 'unfavourable' | 'on_budget' | 'above_budget' | 'below_budget';

/**
 * What a variance (actual − budget) means: more income or profit than
 * budgeted is favourable; more expense than budgeted is unfavourable. For
 * assets, liabilities and equity a larger or smaller movement is neither good
 * nor bad by itself, so it is only called above or below budget.
 */
export function varianceTone(kind: BudgetSection | 'net', variance: string): VarianceTone {
  const v = dec(variance);
  if (v.isZero()) return 'on_budget';
  const above = v.gt(0);
  if (kind === 'asset' || kind === 'liability' || kind === 'equity') return above ? 'above_budget' : 'below_budget';
  if (kind === 'expense') return above ? 'unfavourable' : 'favourable';
  return above ? 'favourable' : 'unfavourable';
}

export const TONE_TEXT: Readonly<Record<VarianceTone, string>> = {
  favourable: 'Favourable',
  unfavourable: 'Unfavourable',
  on_budget: 'On budget',
  above_budget: 'Above budget',
  below_budget: 'Below budget',
};

/** "12.50%" or "—" (no percentage when the budget is zero). */
export function percentText(p: string | null): string {
  if (p === null) return '—';
  const d = dec(p);
  return `${d.gt(0) ? '+' : ''}${toAmount(d)}%`;
}
