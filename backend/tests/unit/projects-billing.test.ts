import { describe, expect, it } from 'vitest';
import { Decimal } from '../../src/common/money/money.js';
import {
  budgetUsage,
  defaultLineLayout,
  fitsInDay,
  formatDay,
  groupTimeForInvoice,
  hoursOf,
  hoursText,
  LINE_LAYOUTS,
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

describe('invoice line layouts (one line for the project, per task, per staff member, per entry)', () => {
  const entries = [
    entry('1', 't-design', 'e-asha', 300, '2026-12-03'),
    entry('2', 't-design', 'e-ravi', 440, '2026-12-01'),
    entry('3', 't-build', 'e-asha', 90, '2026-12-10'),
  ];
  const named = book({ projectName: 'Website Revamp' });

  it('defaults to per task (per staff member for staff hours), as before', () => {
    expect(defaultLineLayout('project_hours')).toBe('task');
    expect(defaultLineLayout('task_hours')).toBe('task');
    expect(defaultLineLayout('staff_hours')).toBe('staff');
    expect(groupTimeForInvoice('project_hours', entries, named, {}, 'task')).toEqual(groupTimeForInvoice('project_hours', entries, named));
  });

  it('project hours as one line for the project: all time at the project rate', () => {
    const lines = groupTimeForInvoice('project_hours', entries, named, {}, 'project');
    expect(lines.map((l) => [l.name, l.hours, l.rate, l.minutes, l.entryIds])).toEqual([['Website Revamp', '13.83', '1500', 830, ['1', '2', '3']]]);
    expect(lines[0]?.description).toBe('Website Revamp — 13.83 hrs (01 Dec 2026 – 10 Dec 2026)');
  });

  it('project hours as one line per staff member, still at the project rate', () => {
    const lines = groupTimeForInvoice('project_hours', entries, named, {}, 'staff');
    expect(lines.map((l) => [l.name, l.hours, l.rate, l.entryIds])).toEqual([
      ['Asha Rao', '6.50', '1500', ['1', '3']],
      ['Ravi Kumar', '7.33', '1500', ['2']],
    ]);
  });

  it('every time entry on its own line, ordered by day, at the billing method rate', () => {
    const lines = groupTimeForInvoice('task_hours', entries, named, {}, 'entry');
    expect(lines.map((l) => [l.name, l.hours, l.rate, l.entryIds])).toEqual([
      ['Design · Ravi Kumar', '7.33', '2000', ['2']],
      ['Design · Asha Rao', '5.00', '2000', ['1']],
      ['Build · Asha Rao', '1.50', '1200.5', ['3']],
    ]);
    expect(lines[0]?.description).toBe('Design · Ravi Kumar — 7.33 hrs (01 Dec 2026)');
  });

  it('never puts time billed at different rates on one line', () => {
    expect(LINE_LAYOUTS.project_hours).toEqual(['project', 'task', 'staff', 'entry']);
    expect(LINE_LAYOUTS.task_hours).toEqual(['task', 'entry']);
    expect(LINE_LAYOUTS.staff_hours).toEqual(['staff', 'entry']);
    expect(() => groupTimeForInvoice('task_hours', entries, named, {}, 'project')).toThrow(RangeError);
    expect(() => groupTimeForInvoice('task_hours', entries, named, {}, 'staff')).toThrow(RangeError);
    expect(() => groupTimeForInvoice('staff_hours', entries, named, {}, 'task')).toThrow(RangeError);
  });

  it('names whoever has no rate, whatever the layout', () => {
    try {
      groupTimeForInvoice('staff_hours', entries, named, {}, 'entry');
      expect.unreachable();
    } catch (err) {
      expect((err as MissingRateError).kind).toBe('staff');
      expect((err as MissingRateError).names).toEqual(['Ravi Kumar']);
    }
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
      type: 'hours', budgetMinutes: 6000, budgetAmount: null, usedMinutes: 2730, usedAmount: null, remainingMinutes: 3270, remainingAmount: null, percent: '45.50', overBudget: false, lines: [],
    });
    expect(budgetUsage({ type: 'amount', minutes: null, amount: '50000' }, { loggedMinutes: 0, invoicedAmount: '30000.00', unbilledValue: '27500.00' })).toEqual({
      type: 'amount', budgetMinutes: null, budgetAmount: '50000.00', usedMinutes: null, usedAmount: '57500.00', remainingMinutes: null, remainingAmount: '-7500.00', percent: '115.00', overBudget: true, lines: [],
    });
    expect(budgetUsage({ type: 'none', minutes: null, amount: null }, { loggedMinutes: 10, invoicedAmount: '0', unbilledValue: '0' })).toBeNull();
    expect(percentOf(new Decimal(1), new Decimal(3))).toBe('33.33');
  });

  it('is exactly on budget without being over it', () => {
    expect(budgetUsage({ type: 'hours', minutes: 600, amount: null }, { loggedMinutes: 600, invoicedAmount: '0', unbilledValue: '0' })).toMatchObject({ percent: '100.00', remainingMinutes: 0, overBudget: false });
  });

  it('compares each task (hours per task) with its budget; the total budget is the sum of the task budgets', () => {
    const usage = budgetUsage({ type: 'hours_per_task', minutes: null, amount: null }, { loggedMinutes: 1050, invoicedAmount: '0', unbilledValue: '0' }, [
      { id: 't-build', name: 'Build', budgetMinutes: 600, usedMinutes: 720 },
      { id: 't-design', name: 'Design', budgetMinutes: 300, usedMinutes: 150 },
      { id: 't-misc', name: 'Misc', budgetMinutes: null, usedMinutes: 180 },
    ]);
    expect(usage).toEqual({
      type: 'hours_per_task',
      budgetMinutes: 900,
      budgetAmount: null,
      // All logged time counts against the project, also time on a task without a budget.
      usedMinutes: 1050,
      usedAmount: null,
      remainingMinutes: -150,
      remainingAmount: null,
      percent: '116.67',
      overBudget: true,
      lines: [
        { id: 't-build', name: 'Build', budgetMinutes: 600, usedMinutes: 720, remainingMinutes: -120, percent: '120.00', overBudget: true },
        { id: 't-design', name: 'Design', budgetMinutes: 300, usedMinutes: 150, remainingMinutes: 150, percent: '50.00', overBudget: false },
        { id: 't-misc', name: 'Misc', budgetMinutes: null, usedMinutes: 180, remainingMinutes: null, percent: null, overBudget: false },
      ],
    });
  });

  it('compares each staff member (hours per staff) with their budget', () => {
    const usage = budgetUsage({ type: 'hours_per_staff', minutes: null, amount: null }, { loggedMinutes: 90, invoicedAmount: '0', unbilledValue: '0' }, [
      { id: 'e-asha', name: 'Asha', budgetMinutes: 120, usedMinutes: 90 },
      { id: 'e-ravi', name: 'Ravi', budgetMinutes: 60, usedMinutes: 0 },
    ]);
    expect(usage).toMatchObject({ type: 'hours_per_staff', budgetMinutes: 180, usedMinutes: 90, remainingMinutes: 90, percent: '50.00', overBudget: false });
    expect(usage?.lines.map((l) => [l.id, l.percent, l.overBudget])).toEqual([['e-asha', '75.00', false], ['e-ravi', '0.00', false]]);
  });

  it('has no per-task or per-staff budget when nobody has budget hours', () => {
    expect(budgetUsage({ type: 'hours_per_task', minutes: null, amount: null }, { loggedMinutes: 60, invoicedAmount: '0', unbilledValue: '0' }, [{ id: 't', name: 'T', budgetMinutes: null, usedMinutes: 60 }])).toBeNull();
    expect(budgetUsage({ type: 'hours_per_staff', minutes: null, amount: null }, { loggedMinutes: 0, invoicedAmount: '0', unbilledValue: '0' })).toBeNull();
  });
});
