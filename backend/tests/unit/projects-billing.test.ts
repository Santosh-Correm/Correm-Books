import { describe, expect, it } from 'vitest';
import { Decimal } from '../../src/common/money/money.js';
import {
  budgetUsage,
  fitsInDay,
  formatDay,
  groupTimeForInvoice,
  hoursOf,
  hoursText,
  lineValue,
  MissingRateError,
  percentOf,
  periodLabel,
  remainingFixedAmount,
  unbilledValue,
  type RateBook,
  type UnbilledEntry,
} from '../../src/modules/projects/domain/time-billing.js';

const book = (over: Partial<RateBook> = {}): RateBook => ({
  projectRate: '1500',
  tasks: new Map([
    ['t-design', { name: 'Design', rate: '2000' }],
    ['t-build', { name: 'Build', rate: '1200.5' }],
    ['t-review', { name: 'Review', rate: null }],
  ]),
  staff: new Map([
    ['e-asha', { name: 'Asha Rao', rate: '1800' }],
    ['e-ravi', { name: 'Ravi Kumar', rate: null }],
  ]),
  ...over,
});

const entry = (id: string, taskId: string, employeeId: string, minutes: number, workDate: string): UnbilledEntry => ({ id, taskId, employeeId, minutes, workDate });

describe('hours from whole minutes', () => {
  it('divides by 60 and rounds half-up to 2 decimals', () => {
    expect(hoursText(740)).toBe('12.33');
    expect(hoursText(90)).toBe('1.50');
    expect(hoursText(1)).toBe('0.02'); // 0.01666… never rounds to zero
    expect(hoursText(0)).toBe('0.00');
    expect(hoursText(1440)).toBe('24.00');
    // 0.125 h = 7.5 min cannot occur; 3 min = 0.05 exactly; 5 min = 0.08333 → 0.08
    expect(hoursText(3)).toBe('0.05');
    expect(hoursText(5)).toBe('0.08');
    expect(hoursText(1001)).toBe('16.68'); // 16.6833…
    expect(hoursOf(45).toFixed(2)).toBe('0.75');
  });

  it('refuses fractional or negative minutes', () => {
    expect(() => hoursOf(1.5)).toThrow(RangeError);
    expect(() => hoursOf(-1)).toThrow(RangeError);
  });

  it('values hours exactly as an invoice line does (rounded hours × rate, 2 decimals)', () => {
    expect(lineValue(740, '1500').toFixed(2)).toBe('18495.00'); // 12.33 × 1500
    expect(lineValue(50, '1200.5').toFixed(2)).toBe('996.42'); // 0.83 × 1200.5 = 996.415 → half-up
  });
});

describe('dates in descriptions', () => {
  it('formats days and periods', () => {
    expect(formatDay('2026-12-01')).toBe('01 Dec 2026');
    expect(periodLabel('2026-12-01', '2026-12-15')).toBe('01 Dec 2026 – 15 Dec 2026');
    expect(periodLabel('2026-12-05', '2026-12-05')).toBe('05 Dec 2026');
    expect(() => formatDay('2026-13-01')).toThrow(RangeError);
  });
});

describe('daily limit', () => {
  it('allows up to 24 hours per employee per day', () => {
    expect(fitsInDay(1200, 240)).toBe(true);
    expect(fitsInDay(1200, 241)).toBe(false);
    expect(fitsInDay(0, 1440)).toBe(true);
  });
});

describe('grouping unbilled time into invoice lines', () => {
  const entries = [
    entry('1', 't-design', 'e-asha', 300, '2026-12-03'),
    entry('2', 't-design', 'e-ravi', 440, '2026-12-01'),
    entry('3', 't-build', 'e-asha', 90, '2026-12-10'),
  ];

  it('project hours: one line per task at the project rate, ordered by name', () => {
    const lines = groupTimeForInvoice('project_hours', entries, book());
    expect(lines.map((l) => [l.name, l.hours, l.rate, l.minutes, l.entryIds])).toEqual([
      ['Build', '1.50', '1500', 90, ['3']],
      ['Design', '12.33', '1500', 740, ['1', '2']],
    ]);
    expect(lines[1]?.description).toBe('Design — 12.33 hrs (01 Dec 2026 – 03 Dec 2026)');
    expect(lines[0]?.description).toBe('Build — 1.50 hrs (10 Dec 2026)');
  });

  it('uses the requested range in the description when given', () => {
    const lines = groupTimeForInvoice('project_hours', entries, book(), { from: '2026-12-01', to: '2026-12-15' });
    expect(lines.map((l) => l.description)).toEqual(['Build — 1.50 hrs (01 Dec 2026 – 15 Dec 2026)', 'Design — 12.33 hrs (01 Dec 2026 – 15 Dec 2026)']);
  });

  it('task hours: one line per task at the task rate; refuses tasks without a rate', () => {
    const lines = groupTimeForInvoice('task_hours', entries, book());
    expect(lines.map((l) => [l.name, l.rate])).toEqual([
      ['Build', '1200.5'],
      ['Design', '2000'],
    ]);
    const withReview = [...entries, entry('4', 't-review', 'e-asha', 60, '2026-12-11')];
    try {
      groupTimeForInvoice('task_hours', withReview, book());
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(MissingRateError);
      expect((err as MissingRateError).kind).toBe('task');
      expect((err as MissingRateError).names).toEqual(['Review']);
    }
  });

  it('staff hours: one line per staff member at the staff rate; refuses staff without a rate', () => {
    const asha = entries.filter((e) => e.employeeId === 'e-asha');
    const lines = groupTimeForInvoice('staff_hours', asha, book());
    expect(lines.map((l) => [l.name, l.hours, l.rate, l.entryIds])).toEqual([['Asha Rao', '6.50', '1800', ['1', '3']]]);
    expect(() => groupTimeForInvoice('staff_hours', entries, book())).toThrow(MissingRateError);
  });

  it('project hours without a project rate is refused', () => {
    expect(() => groupTimeForInvoice('project_hours', entries, book({ projectRate: null }))).toThrow(MissingRateError);
  });

  it('returns no lines for no entries', () => {
    expect(groupTimeForInvoice('task_hours', [], book())).toEqual([]);
  });
});

describe('value of unbilled time', () => {
  it('sums per group at current rates and reports missing rates', () => {
    expect(unbilledValue('project_hours', new Map([['t-design', 740], ['t-build', 90]]), book())).toEqual({ value: '20745.00', complete: true });
    expect(unbilledValue('task_hours', new Map([['t-design', 60], ['t-review', 60]]), book())).toEqual({ value: '2000.00', complete: false });
    expect(unbilledValue('staff_hours', new Map([['e-asha', 30]]), book())).toEqual({ value: '900.00', complete: true });
    expect(unbilledValue('fixed_cost', new Map([['t-design', 600]]), book())).toEqual({ value: '0.00', complete: true });
  });
});

describe('fixed price and budgets', () => {
  it('leaves what is not yet invoiced, never below zero', () => {
    expect(remainingFixedAmount('100000', '40000').toFixed(2)).toBe('60000.00');
    expect(remainingFixedAmount('100000', '100000').toFixed(2)).toBe('0.00');
    expect(remainingFixedAmount('100000', '120000').toFixed(2)).toBe('0.00');
  });

  it('computes budget usage for hours and amounts', () => {
    expect(budgetUsage({ type: 'hours', minutes: 6000, amount: null }, { loggedMinutes: 2730, invoicedAmount: '0', unbilledValue: '0' })).toEqual({
      type: 'hours', budgetMinutes: 6000, budgetAmount: null, usedMinutes: 2730, usedAmount: null, percent: '45.50',
    });
    expect(budgetUsage({ type: 'amount', minutes: null, amount: '50000' }, { loggedMinutes: 0, invoicedAmount: '30000.00', unbilledValue: '27500.00' })).toEqual({
      type: 'amount', budgetMinutes: null, budgetAmount: '50000.00', usedMinutes: null, usedAmount: '57500.00', percent: '115.00',
    });
    expect(budgetUsage({ type: 'none', minutes: null, amount: null }, { loggedMinutes: 10, invoicedAmount: '0', unbilledValue: '0' })).toBeNull();
    expect(percentOf(new Decimal(1), new Decimal(3))).toBe('33.33');
  });
});
