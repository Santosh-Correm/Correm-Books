import { Decimal, ZERO, dec, roundTo, toAmountString } from '../../../common/money/money.js';

/**
 * Pure rules of project billing (no database): hours from whole minutes,
 * grouping unbilled time into invoice lines per billing method, the value of
 * unbilled time, what is left of a fixed price, and budget usage.
 * All money and hours are Decimal; JavaScript floats are never used.
 */

export const MINUTES_PER_DAY = 1440;

export type BillingMethod = 'fixed_cost' | 'project_hours' | 'task_hours' | 'staff_hours';
export type TimeBillingMethod = Exclude<BillingMethod, 'fixed_cost'>;

/** Hours of whole minutes for an invoice line: minutes ÷ 60, half-up to 2 decimals. */
export function hoursOf(minutes: number): Decimal {
  if (!Number.isSafeInteger(minutes) || minutes < 0) throw new RangeError('minutes must be a non-negative whole number');
  return roundTo(new Decimal(minutes).dividedBy(60), 2);
}

/** "12.33" */
export function hoursText(minutes: number): string {
  return toAmountString(hoursOf(minutes));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** "2026-12-01" → "01 Dec 2026" */
export function formatDay(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month) throw new RangeError(`not a date: ${isoDate}`);
  return `${m[3] ?? ''} ${month} ${m[1] ?? ''}`;
}

/** "01 Dec 2026 – 15 Dec 2026", or one day when both ends are the same. */
export function periodLabel(from: string, to: string): string {
  return from === to ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`;
}

/** Whether a day's total stays within 24 hours after adding `minutes`. */
export function fitsInDay(alreadyLogged: number, minutes: number): boolean {
  return alreadyLogged + minutes <= MINUTES_PER_DAY;
}

export interface UnbilledEntry {
  id: string;
  taskId: string;
  employeeId: string;
  minutes: number;
  /** YYYY-MM-DD */
  workDate: string;
}

/** Rates and names a project's time is billed with. */
export interface RateBook {
  projectRate: string | null;
  tasks: ReadonlyMap<string, { name: string; rate: string | null }>;
  staff: ReadonlyMap<string, { name: string; rate: string | null }>;
}

export interface TimeLineGroup {
  /** taskId (project / task hours) or employeeId (staff hours). */
  key: string;
  name: string;
  rate: string;
  minutes: number;
  /** Quantity of the invoice line, e.g. "12.33". */
  hours: string;
  entryIds: string[];
  description: string;
}

/** Some groups with unbilled time have no hourly rate (task or staff member). */
export class MissingRateError extends Error {
  constructor(
    readonly kind: 'project' | 'task' | 'staff',
    readonly names: readonly string[],
  ) {
    super(`missing ${kind} rate`);
    this.name = 'MissingRateError';
  }
}

/** What a method groups time by: one invoice line per task, or per staff member. */
export const groupKeyOf = (method: TimeBillingMethod, e: Pick<UnbilledEntry, 'taskId' | 'employeeId'>): string => (method === 'staff_hours' ? e.employeeId : e.taskId);

function groupInfo(method: TimeBillingMethod, key: string, book: RateBook): { name: string; rate: string | null } {
  if (method === 'staff_hours') {
    const s = book.staff.get(key);
    return { name: s?.name ?? 'Staff member', rate: s?.rate ?? null };
  }
  const t = book.tasks.get(key);
  return { name: t?.name ?? 'Task', rate: method === 'project_hours' ? book.projectRate : (t?.rate ?? null) };
}

/**
 * Groups unbilled, billable time into invoice lines:
 *   project hours — one line per task at the project's rate;
 *   task hours    — one line per task at the task's rate;
 *   staff hours   — one line per staff member at the staff member's rate.
 * Quantity is the group's minutes ÷ 60 (half-up, 2 decimals). The period in
 * the description is the requested range, or the group's first and last day.
 * Lines are ordered by name. Throws MissingRateError naming every group
 * without a rate.
 */
export function groupTimeForInvoice(method: TimeBillingMethod, entries: readonly UnbilledEntry[], book: RateBook, range: { from?: string | undefined; to?: string | undefined } = {}): TimeLineGroup[] {
  const groups = new Map<string, { minutes: number; ids: string[]; first: string; last: string }>();
  for (const e of entries) {
    if (!Number.isSafeInteger(e.minutes) || e.minutes < 1) throw new RangeError('entry minutes must be a positive whole number');
    const key = groupKeyOf(method, e);
    const g = groups.get(key);
    if (g) {
      g.minutes += e.minutes;
      g.ids.push(e.id);
      if (e.workDate < g.first) g.first = e.workDate;
      if (e.workDate > g.last) g.last = e.workDate;
    } else {
      groups.set(key, { minutes: e.minutes, ids: [e.id], first: e.workDate, last: e.workDate });
    }
  }
  const missing: string[] = [];
  const lines: TimeLineGroup[] = [];
  for (const [key, g] of groups) {
    const info = groupInfo(method, key, book);
    if (info.rate === null) {
      missing.push(info.name);
      continue;
    }
    const hours = hoursText(g.minutes);
    const period = periodLabel(range.from ?? g.first, range.to ?? g.last);
    lines.push({ key, name: info.name, rate: info.rate, minutes: g.minutes, hours, entryIds: g.ids, description: `${info.name} — ${hours} hrs (${period})` });
  }
  if (missing.length > 0) throw new MissingRateError(method === 'staff_hours' ? 'staff' : method === 'task_hours' ? 'task' : 'project', [...new Set(missing)].sort((a, b) => a.localeCompare(b)));
  return lines.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
}

/** Value of hours at a rate, as an invoice line computes it (2 decimals, half-up). */
export function lineValue(minutes: number, rate: string): Decimal {
  return roundTo(hoursOf(minutes).times(dec(rate)), 2);
}

/**
 * Estimated value of unbilled time at current rates, computed per invoice-line
 * group exactly as an invoice would be. Groups without a rate are left out and
 * reported through `complete: false`.
 */
export function unbilledValue(method: BillingMethod, minutesByGroup: ReadonlyMap<string, number>, book: RateBook): { value: string; complete: boolean } {
  if (method === 'fixed_cost') return { value: '0.00', complete: true };
  let value = ZERO;
  let complete = true;
  for (const [key, minutes] of minutesByGroup) {
    if (minutes <= 0) continue;
    const { rate } = groupInfo(method, key, book);
    if (rate === null) complete = false;
    else value = value.plus(lineValue(minutes, rate));
  }
  return { value: toAmountString(value), complete };
}

/** What is left to invoice of a fixed price (never below zero). */
export function remainingFixedAmount(fixedCostAmount: string, invoiced: string): Decimal {
  const left = dec(fixedCostAmount).minus(dec(invoiced));
  return left.isNegative() ? ZERO : left;
}

/** Percent used of a budget, half-up to 2 decimals ("45.50"); may exceed 100. */
export function percentOf(used: Decimal, budget: Decimal): string {
  if (budget.lte(0)) return '0.00';
  return toAmountString(used.times(100).dividedBy(budget));
}

export interface BudgetUsage {
  type: 'hours' | 'amount';
  budgetMinutes: number | null;
  budgetAmount: string | null;
  usedMinutes: number | null;
  usedAmount: string | null;
  percent: string;
}

/**
 * Budget usage: an hours budget is used by all logged time; an amount budget
 * by what was invoiced (before tax) plus unbilled time at current rates.
 */
export function budgetUsage(
  budget: { type: 'none' | 'hours' | 'amount'; minutes: number | null; amount: string | null },
  used: { loggedMinutes: number; invoicedAmount: string; unbilledValue: string },
): BudgetUsage | null {
  if (budget.type === 'hours' && budget.minutes !== null) {
    return { type: 'hours', budgetMinutes: budget.minutes, budgetAmount: null, usedMinutes: used.loggedMinutes, usedAmount: null, percent: percentOf(new Decimal(used.loggedMinutes), new Decimal(budget.minutes)) };
  }
  if (budget.type === 'amount' && budget.amount !== null) {
    const spent = dec(used.invoicedAmount).plus(dec(used.unbilledValue));
    return { type: 'amount', budgetMinutes: null, budgetAmount: toAmountString(dec(budget.amount)), usedMinutes: null, usedAmount: toAmountString(spent), percent: percentOf(spent, dec(budget.amount)) };
  }
  return null;
}
