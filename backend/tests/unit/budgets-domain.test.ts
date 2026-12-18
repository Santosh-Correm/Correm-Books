import { describe, expect, it } from 'vitest';
import { Decimal } from '../../src/common/money/money.js';
import {
  PERIOD_COUNT,
  budgetPeriods,
  budgetYear,
  compareBudget,
  compareBudgetAccounts,
  fiscalYearStartDate,
  periodIndexOfMonth,
  prefillAmounts,
  previousYearStart,
  sectionOf,
  sumIntoPeriods,
  varianceOf,
} from '../../src/modules/accounting/domain/budgets.js';

const d = (s: string) => new Decimal(s);
const ds = (...xs: string[]) => xs.map(d);

describe('budget years', () => {
  it('starts on the first day of the organisation\'s start month', () => {
    expect(fiscalYearStartDate(2026, 4)).toBe('2026-04-01');
    expect(fiscalYearStartDate(2026, 1)).toBe('2026-01-01');
    expect(fiscalYearStartDate(2026, 10)).toBe('2026-10-01');
    expect(() => fiscalYearStartDate(2026, 13)).toThrow();
  });

  it('labels and bounds the year (April and January starts)', () => {
    expect(budgetYear('2026-04-01')).toEqual({ startYear: 2026, label: '2026-27', start: '2026-04-01', end: '2027-03-31' });
    expect(budgetYear('2026-01-01')).toEqual({ startYear: 2026, label: '2026', start: '2026-01-01', end: '2026-12-31' });
    expect(budgetYear('2027-03-01')).toEqual({ startYear: 2027, label: '2027-28', start: '2027-03-01', end: '2028-02-29' });
    expect(() => budgetYear('2026-04-02')).toThrow();
  });

  it('knows the year before', () => {
    expect(previousYearStart('2026-04-01')).toBe('2025-04-01');
    expect(previousYearStart('2026-01-01')).toBe('2025-01-01');
  });
});

describe('budget periods', () => {
  it('monthly: 12 months from the first month, with short and spelled-out labels', () => {
    const p = budgetPeriods('2026-04-01', 'monthly');
    expect(p).toHaveLength(12);
    expect(p[0]).toEqual({ index: 0, label: 'Apr 2026', title: 'April 2026', start: '2026-04-01', end: '2026-04-30' });
    expect(p[10]).toMatchObject({ label: 'Feb 2027', start: '2027-02-01', end: '2027-02-28' });
    expect(p[11]).toMatchObject({ index: 11, label: 'Mar 2027', title: 'March 2027', start: '2027-03-01', end: '2027-03-31' });
  });

  it('quarterly: four quarters; labels show both years when a quarter spans two', () => {
    const p = budgetPeriods('2026-04-01', 'quarterly');
    expect(p.map((x) => x.label)).toEqual(['Q1 (Apr–Jun 2026)', 'Q2 (Jul–Sep 2026)', 'Q3 (Oct–Dec 2026)', 'Q4 (Jan–Mar 2027)']);
    expect(p[3]).toMatchObject({ start: '2027-01-01', end: '2027-03-31', title: 'Quarter 4, January to March 2027' });
    const nov = budgetPeriods('2026-11-01', 'quarterly');
    expect(nov[0]).toMatchObject({ label: 'Q1 (Nov 2026–Jan 2027)', title: 'Quarter 1, November 2026 to January 2027', start: '2026-11-01', end: '2027-01-31' });
  });

  it('yearly: one period covering the whole year', () => {
    expect(budgetPeriods('2026-04-01', 'yearly')).toEqual([{ index: 0, label: 'FY 2026-27', title: 'Financial year 2026-27', start: '2026-04-01', end: '2027-03-31' }]);
    expect(budgetPeriods('2028-01-01', 'yearly')[0]).toMatchObject({ label: 'FY 2028', end: '2028-12-31' });
  });

  it('half-yearly: two halves of six months', () => {
    const p = budgetPeriods('2026-04-01', 'half_yearly');
    expect(p).toEqual([
      { index: 0, label: 'Apr 2026 – Sep 2026', title: 'First half, April to September 2026', start: '2026-04-01', end: '2026-09-30' },
      { index: 1, label: 'Oct 2026 – Mar 2027', title: 'Second half, October 2026 to March 2027', start: '2026-10-01', end: '2027-03-31' },
    ]);
    expect(budgetPeriods('2026-01-01', 'half_yearly').map((x) => x.label)).toEqual(['Jan 2026 – Jun 2026', 'Jul 2026 – Dec 2026']);
  });

  it('has 12 / 4 / 2 / 1 periods', () => {
    expect(PERIOD_COUNT).toEqual({ monthly: 12, quarterly: 4, half_yearly: 2, yearly: 1 });
  });

  it('places a month in its period, and nothing outside the year', () => {
    expect(periodIndexOfMonth('2026-04-01', '2026-04-01', 'monthly')).toBe(0);
    expect(periodIndexOfMonth('2026-04-01', '2027-03-01', 'monthly')).toBe(11);
    expect(periodIndexOfMonth('2026-04-01', '2026-06-01', 'quarterly')).toBe(0);
    expect(periodIndexOfMonth('2026-04-01', '2026-07-01', 'quarterly')).toBe(1);
    expect(periodIndexOfMonth('2026-04-01', '2027-03-01', 'quarterly')).toBe(3);
    expect(periodIndexOfMonth('2026-04-01', '2026-12-01', 'yearly')).toBe(0);
    expect(periodIndexOfMonth('2026-04-01', '2026-09-01', 'half_yearly')).toBe(0);
    expect(periodIndexOfMonth('2026-04-01', '2026-10-01', 'half_yearly')).toBe(1);
    expect(periodIndexOfMonth('2026-04-01', '2026-03-01', 'monthly')).toBeNull();
    expect(periodIndexOfMonth('2026-04-01', '2027-04-01', 'monthly')).toBeNull();
  });
});

describe('actuals per period', () => {
  it('adds monthly movements into periods per account, ignoring months outside the year', () => {
    const rows = [
      { accountId: 'a', month: '2026-04-01', amount: d('100') },
      { accountId: 'a', month: '2026-05-01', amount: d('50.50') },
      { accountId: 'a', month: '2026-07-01', amount: d('-20') },
      { accountId: 'b', month: '2027-03-01', amount: d('7') },
      { accountId: 'b', month: '2027-04-01', amount: d('999') },
    ];
    const q = sumIntoPeriods(rows, '2026-04-01', 'quarterly');
    expect(q.get('a')?.map((x) => x.toFixed(2))).toEqual(['150.50', '-20.00', '0.00', '0.00']);
    expect(q.get('b')?.map((x) => x.toFixed(2))).toEqual(['0.00', '0.00', '0.00', '7.00']);
    const y = sumIntoPeriods(rows, '2026-04-01', 'yearly');
    expect(y.get('a')?.map((x) => x.toFixed(2))).toEqual(['130.50']);
    expect(sumIntoPeriods(rows, '2026-04-01', 'monthly').get('a')?.[2]?.toFixed(2)).toBe('0.00');
    expect(sumIntoPeriods(rows, '2026-04-01', 'half_yearly').get('b')?.map((x) => x.toFixed(2))).toEqual(['0.00', '7.00']);
  });

  it('prefill amounts are 2-decimal strings and never negative', () => {
    expect(prefillAmounts(ds('100.005', '-3', '0'), 4)).toEqual(['100.01', '0.00', '0.00', '0.00']);
    expect(prefillAmounts(undefined, 1)).toEqual(['0.00']);
  });

  it('prefill can raise or lower every amount by a percentage, with exact decimals', () => {
    expect(prefillAmounts(ds('1000', '333.33', '0.05'), 3, d('10'))).toEqual(['1100.00', '366.66', '0.06']);
    expect(prefillAmounts(ds('1000', '19500'), 2, d('-5'))).toEqual(['950.00', '18525.00']);
    expect(prefillAmounts(ds('0.10'), 1, d('12.5'))).toEqual(['0.11']);
    expect(prefillAmounts(ds('2500.75'), 1, d('-100'))).toEqual(['0.00']);
    expect(prefillAmounts(ds('-200'), 1, d('50'))).toEqual(['0.00']);
  });
});

describe('variance', () => {
  it('is actual − budget, with a percentage of the budget', () => {
    expect(varianceOf(d('1000'), d('1200'))).toEqual({ budget: '1000.00', actual: '1200.00', variance: '200.00', variancePercent: '20.00' });
    expect(varianceOf(d('1000'), d('750.50'))).toEqual({ budget: '1000.00', actual: '750.50', variance: '-249.50', variancePercent: '-24.95' });
    expect(varianceOf(d('3'), d('1')).variancePercent).toBe('-66.67');
  });

  it('has no percentage when the budget is zero', () => {
    expect(varianceOf(d('0'), d('500'))).toEqual({ budget: '0.00', actual: '500.00', variance: '500.00', variancePercent: null });
    expect(varianceOf(d('0'), d('0')).variancePercent).toBeNull();
  });

  it('uses the size of a negative budget (a planned loss) for the percentage', () => {
    expect(varianceOf(d('-1000'), d('-500'))).toMatchObject({ variance: '500.00', variancePercent: '50.00' });
  });
});

describe('budget vs actuals', () => {
  const accounts = [
    { accountId: 'sales', section: 'income' as const, budget: ds('1000', '1000', '1000', '1000'), actual: ds('1100', '900', '0', '0') },
    { accountId: 'rent', section: 'expense' as const, budget: ds('400', '400', '400', '400'), actual: ds('400', '500', '0', '0') },
    { accountId: 'ads', section: 'expense' as const, budget: ds('100', '0', '0', '0'), actual: ds('50', '25', '0', '0') },
    // Balance-sheet accounts: actual = net movement of the period in the account's normal direction.
    { accountId: 'equipment', section: 'asset' as const, budget: ds('5000', '0', '0', '0'), actual: ds('6000', '-200', '0', '0') },
    { accountId: 'loan', section: 'liability' as const, budget: ds('2000', '0', '0', '0'), actual: ds('1500', '-100', '0', '0') },
    { accountId: 'capital', section: 'equity' as const, budget: ds('1000', '0', '0', '0'), actual: ds('1000', '0', '0', '0') },
  ];

  it('compares every account per period and in total', () => {
    const c = compareBudget(accounts, 3);
    const rent = c.accounts.find((a) => a.accountId === 'rent');
    expect(rent?.periods[1]).toEqual({ budget: '400.00', actual: '500.00', variance: '100.00', variancePercent: '25.00' });
    expect(rent?.total).toEqual({ budget: '1600.00', actual: '900.00', variance: '-700.00', variancePercent: '-43.75' });
    expect(c.accounts.find((a) => a.accountId === 'ads')?.periods[1]?.variancePercent).toBeNull();
  });

  it('totals income, expenses and net (income − expenses); balance-sheet accounts never enter net profit', () => {
    const c = compareBudget(accounts, 3);
    expect(c.totals.income.total).toEqual({ budget: '4000.00', actual: '2000.00', variance: '-2000.00', variancePercent: '-50.00' });
    expect(c.totals.expense.periods[0]).toEqual({ budget: '500.00', actual: '450.00', variance: '-50.00', variancePercent: '-10.00' });
    expect(c.totals.expense.total).toMatchObject({ budget: '1700.00', actual: '975.00' });
    expect(c.totals.net.periods[0]).toEqual({ budget: '500.00', actual: '650.00', variance: '150.00', variancePercent: '30.00' });
    expect(c.totals.net.total).toMatchObject({ budget: '2300.00', actual: '1025.00', variance: '-1275.00' });
  });

  it('covers only the periods up to "through"', () => {
    const c = compareBudget(accounts, 1);
    expect(c.accounts[0]?.periods).toHaveLength(2);
    expect(c.totals.income.total).toEqual({ budget: '2000.00', actual: '2000.00', variance: '0.00', variancePercent: '0.00' });
    expect(c.totals.net.total).toMatchObject({ budget: '1100.00', actual: '1025.00', variance: '-75.00' });
  });

  it('totals assets, liabilities and equity per section, with variance = actual − budget', () => {
    const c = compareBudget(accounts, 3);
    // More was spent on equipment than planned: the asset grew by more than budgeted (+1000) …
    expect(c.totals.asset.periods[0]).toEqual({ budget: '5000.00', actual: '6000.00', variance: '1000.00', variancePercent: '20.00' });
    // … and a movement against the normal direction (depreciation, a repayment) is a negative actual.
    expect(c.totals.asset.periods[1]).toEqual({ budget: '0.00', actual: '-200.00', variance: '-200.00', variancePercent: null });
    expect(c.totals.asset.total).toEqual({ budget: '5000.00', actual: '5800.00', variance: '800.00', variancePercent: '16.00' });
    // Borrowed less than planned: a liability below budget has a negative variance.
    expect(c.totals.liability.total).toEqual({ budget: '2000.00', actual: '1400.00', variance: '-600.00', variancePercent: '-30.00' });
    expect(c.totals.equity.total).toEqual({ budget: '1000.00', actual: '1000.00', variance: '0.00', variancePercent: '0.00' });
    expect(c.accounts.find((a) => a.accountId === 'loan')).toMatchObject({ section: 'liability', total: { variance: '-600.00' } });
  });

  it('gives empty sections zero totals', () => {
    const c = compareBudget(accounts.filter((a) => a.section === 'income'), 0);
    expect(c.totals.asset.total).toEqual({ budget: '0.00', actual: '0.00', variance: '0.00', variancePercent: null });
    expect(c.totals.net.total).toMatchObject({ budget: '1000.00', actual: '1100.00' });
  });

  it('classifies accounts by type', () => {
    expect([sectionOf('income'), sectionOf('expense'), sectionOf('asset'), sectionOf('liability'), sectionOf('equity')]).toEqual(['income', 'expense', 'asset', 'liability', 'equity']);
  });

  it('lists income, expenses, assets, liabilities and equity, each by code then name (Zoho order)', () => {
    const accounts = [
      { code: '6030', name: 'Rent Expense', type: 'expense' },
      { code: null, name: 'zeta income', type: 'income' },
      { code: '5000', name: 'Cost of Goods Sold', type: 'expense' },
      { code: '4900', name: 'Other Income', type: 'income' },
      { code: null, name: 'Alpha income', type: 'income' },
      { code: '4000', name: 'Sales', type: 'income' },
      { code: '6900', name: 'Rounding Off', type: 'expense' },
      { code: '3000', name: "Owner's Equity", type: 'equity' },
      { code: '2100', name: 'Bank Loan', type: 'liability' },
      { code: '1500', name: 'Furniture', type: 'asset' },
      { code: '1000', name: 'Cash', type: 'asset' },
    ];
    expect([...accounts].sort(compareBudgetAccounts).map((a) => a.name)).toEqual([
      'Sales', 'Other Income', 'Alpha income', 'zeta income', 'Cost of Goods Sold', 'Rent Expense', 'Rounding Off', 'Cash', 'Furniture', 'Bank Loan', "Owner's Equity",
    ]);
  });
});
