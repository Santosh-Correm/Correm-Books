import { describe, expect, it } from 'vitest';
import { compareAccounts, fillAll, gridTotals, hasAnyAmount, parseAmountInput, percentText, periodColumns, sumInputs, varianceTone } from '../budget-grid';

describe('period columns (same wording as the server)', () => {
  it('monthly from the first month of the financial year', () => {
    const c = periodColumns('2026-04-01', 'monthly', '2026-27');
    expect(c).toHaveLength(12);
    expect(c[0]).toEqual({ index: 0, label: 'Apr 2026', title: 'April 2026' });
    expect(c[11]).toEqual({ index: 11, label: 'Mar 2027', title: 'March 2027' });
  });

  it('quarterly, half-yearly and yearly', () => {
    expect(periodColumns('2026-04-01', 'quarterly', '2026-27').map((x) => x.label)).toEqual(['Q1 (Apr–Jun 2026)', 'Q2 (Jul–Sep 2026)', 'Q3 (Oct–Dec 2026)', 'Q4 (Jan–Mar 2027)']);
    expect(periodColumns('2026-11-01', 'quarterly', '2026-27')[0]).toEqual({ index: 0, label: 'Q1 (Nov 2026–Jan 2027)', title: 'Quarter 1, November 2026 to January 2027' });
    expect(periodColumns('2026-04-01', 'half_yearly', '2026-27')).toEqual([
      { index: 0, label: 'Apr 2026 – Sep 2026', title: 'First half, April to September 2026' },
      { index: 1, label: 'Oct 2026 – Mar 2027', title: 'Second half, October 2026 to March 2027' },
    ]);
    expect(periodColumns('2026-01-01', 'yearly', '2026')).toEqual([{ index: 0, label: 'FY 2026', title: 'Financial year 2026' }]);
  });

  it('nothing for a start that is not the first of a month', () => {
    expect(periodColumns('2026-04-02', 'monthly', '2026-27')).toEqual([]);
  });
});

describe('amount inputs', () => {
  it('accepts non-negative amounts with up to 2 decimals; blank is zero', () => {
    expect(parseAmountInput('')).toBe('0');
    expect(parseAmountInput('  ')).toBe('0');
    expect(parseAmountInput('1250.5')).toBe('1250.5');
    expect(parseAmountInput('₹ 1,23,456.75')).toBe('123456.75');
    expect(parseAmountInput('007')).toBe('7');
    expect(parseAmountInput('0.50')).toBe('0.50');
  });

  it('refuses negatives, more than 2 decimals and text', () => {
    expect(parseAmountInput('-5')).toBeNull();
    expect(parseAmountInput('1.005')).toBeNull();
    expect(parseAmountInput('abc')).toBeNull();
    expect(parseAmountInput('1e5')).toBeNull();
  });

  it('adds exactly, ignoring invalid entries', () => {
    expect(sumInputs(['0.1', '0.2', '', 'x'])).toBe('0.30');
    expect(sumInputs(['99999999999.99', '0.01'])).toBe('100000000000.00');
  });

  it('fills every period and knows whether anything was typed', () => {
    expect(fillAll(4, '2500')).toEqual(['2500', '2500', '2500', '2500']);
    expect(hasAnyAmount([{ amounts: ['', '0', '0.00'] }])).toBe(false);
    expect(hasAnyAmount([{ amounts: ['', '5'] }])).toBe(true);
  });
});

describe('grid totals', () => {
  it('per period for every section, and net from income and expenses only', () => {
    const t = gridTotals(
      [
        { section: 'income', amounts: ['1000', '1000.50'] },
        { section: 'income', amounts: ['', '200'] },
        { section: 'expense', amounts: ['400', 'bad'] },
        { section: 'asset', amounts: ['9', '9'] },
        { section: 'liability', amounts: ['5000', ''] },
      ],
      2,
    );
    expect(t).toEqual({
      income: { periods: ['1000.00', '1200.50'], total: '2200.50' },
      expense: { periods: ['400.00', '0.00'], total: '400.00' },
      asset: { periods: ['9.00', '9.00'], total: '18.00' },
      liability: { periods: ['5000.00', '0.00'], total: '5000.00' },
      equity: { periods: ['0.00', '0.00'], total: '0.00' },
      net: { periods: ['600.00', '1200.50'], total: '1800.50' },
    });
  });
});

describe('ordering (Zoho)', () => {
  it('income, expenses, assets, liabilities, equity; by code (none last), then name', () => {
    const rows = [
      { code: '3000', name: 'Capital', type: 'equity' },
      { code: '6030', name: 'Rent Expense', type: 'expense' },
      { code: '2100', name: 'Loan', type: 'liability' },
      { code: null, name: 'beta', type: 'income' },
      { code: '5000', name: 'Cost of Goods Sold', type: 'expense' },
      { code: '1500', name: 'Furniture', type: 'asset' },
      { code: '4900', name: 'Other Income', type: 'income' },
      { code: null, name: 'Alpha', type: 'income' },
      { code: '4000', name: 'Sales', type: 'income' },
    ];
    expect([...rows].sort(compareAccounts).map((r) => r.name)).toEqual(['Sales', 'Other Income', 'Alpha', 'beta', 'Cost of Goods Sold', 'Rent Expense', 'Furniture', 'Loan', 'Capital']);
  });
});

describe('variance tone', () => {
  it('more income or profit than budgeted is favourable', () => {
    expect(varianceTone('income', '500.00')).toBe('favourable');
    expect(varianceTone('income', '-1.00')).toBe('unfavourable');
    expect(varianceTone('net', '10.00')).toBe('favourable');
    expect(varianceTone('net', '-10.00')).toBe('unfavourable');
  });

  it('more expense than budgeted is unfavourable', () => {
    expect(varianceTone('expense', '300.00')).toBe('unfavourable');
    expect(varianceTone('expense', '-300.00')).toBe('favourable');
  });

  it('balance-sheet movements are above or below budget, never good or bad by themselves', () => {
    expect(varianceTone('asset', '1000.00')).toBe('above_budget');
    expect(varianceTone('liability', '-600.00')).toBe('below_budget');
    expect(varianceTone('equity', '0.00')).toBe('on_budget');
  });

  it('zero is on budget', () => {
    expect(varianceTone('expense', '0.00')).toBe('on_budget');
    expect(varianceTone('income', '-0.00')).toBe('on_budget');
  });

  it('percent text', () => {
    expect(percentText('12.5')).toBe('+12.50%');
    expect(percentText('-24.95')).toBe('-24.95%');
    expect(percentText('0.00')).toBe('0.00%');
    expect(percentText(null)).toBe('—');
  });
});
