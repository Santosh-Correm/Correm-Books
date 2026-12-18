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
  /** Shown on the invoice line when all time is billed as one line. */
  projectName?: string;
  projectRate: string | null;
  tasks: ReadonlyMap<string, { name: string; rate: string | null }>;
  staff: ReadonlyMap<string, { name: string; rate: string | null }>;
}

/**
 * How billed time is shown on the invoice (as Zoho's "display line items as"):
 * one line for the whole project, one per task, one per staff member, or one
 * per time entry.
 */
export type LineLayout = 'project' | 'task' | 'staff' | 'entry';

/**
 * Layouts a billing method allows: a line has one rate, so time billed at
 * different rates (per task, per staff member) is never merged into one line.
 */
export const LINE_LAYOUTS: Readonly<Record<TimeBillingMethod, readonly LineLayout[]>> = {
  project_hours: ['project', 'task', 'staff', 'entry'],
  task_hours: ['task', 'entry'],
  staff_hours: ['staff', 'entry'],
};

/** The layout used when none is chosen: per task, or per staff member for staff hours. */
export const defaultLineLayout = (method: TimeBillingMethod): LineLayout => (method === 'staff_hours' ? 'staff' : 'task');

export interface TimeLineGroup {
  /** What the line groups: 'project', a taskId, an employeeId or a time entry id. */
  key: string;
  name: string;
  rate: string;
  minutes: number;
  /** Quantity of the invoice line, e.g. "12.33". */
  hours: string;
  entryIds: string[];
  description: string;
  /** Earliest work day in the line (YYYY-MM-DD). */
  first: string;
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

const layoutKeyOf = (layout: LineLayout, e: UnbilledEntry): string =>
  layout === 'project' ? 'project' : layout === 'task' ? e.taskId : layout === 'staff' ? e.employeeId : e.id;

/** The hourly rate one entry is billed at under a billing method. */
function rateOf(method: TimeBillingMethod, e: Pick<UnbilledEntry, 'taskId' | 'employeeId'>, book: RateBook): string | null {
  if (method === 'project_hours') return book.projectRate;
  if (method === 'task_hours') return book.tasks.get(e.taskId)?.rate ?? null;
  return book.staff.get(e.employeeId)?.rate ?? null;
}

/** Whose rate is missing, named as the method sets rates (the project, a task or a staff member). */
const rateOwnerName = (method: TimeBillingMethod, e: Pick<UnbilledEntry, 'taskId' | 'employeeId'>, book: RateBook): string =>
  method === 'project_hours' ? (book.projectName ?? 'Project') : method === 'task_hours' ? (book.tasks.get(e.taskId)?.name ?? 'Task') : (book.staff.get(e.employeeId)?.name ?? 'Staff member');

function groupInfo(method: TimeBillingMethod, key: string, book: RateBook): { name: string; rate: string | null } {
  if (method === 'staff_hours') {
    const s = book.staff.get(key);
    return { name: s?.name ?? 'Staff member', rate: s?.rate ?? null };
  }
  const t = book.tasks.get(key);
  return { name: t?.name ?? 'Task', rate: method === 'project_hours' ? book.projectRate : (t?.rate ?? null) };
}

/**
 * Groups unbilled, billable time into invoice lines. The layout decides what
 * one line holds (see LineLayout); by default:
 *   project hours — one line per task at the project's rate;
 *   task hours    — one line per task at the task's rate;
 *   staff hours   — one line per staff member at the staff member's rate.
 * Quantity is the group's minutes ÷ 60 (half-up, 2 decimals). The period in
 * the description is the requested range, or the group's first and last day
 * (an entry line shows its own day). Lines are ordered by name (entries by
 * day, then name). Throws MissingRateError naming everything without a rate,
 * and RangeError for a layout the method does not allow.
 */
export function groupTimeForInvoice(
  method: TimeBillingMethod,
  entries: readonly UnbilledEntry[],
  book: RateBook,
  range: { from?: string | undefined; to?: string | undefined } = {},
  layout: LineLayout = defaultLineLayout(method),
): TimeLineGroup[] {
  if (!LINE_LAYOUTS[method].includes(layout)) throw new RangeError(`layout ${layout} is not allowed for ${method}`);
  const groups = new Map<string, { minutes: number; ids: string[]; first: string; last: string; sample: UnbilledEntry }>();
  for (const e of entries) {
    if (!Number.isSafeInteger(e.minutes) || e.minutes < 1) throw new RangeError('entry minutes must be a positive whole number');
    const key = layoutKeyOf(layout, e);
    const g = groups.get(key);
    if (g) {
      g.minutes += e.minutes;
      g.ids.push(e.id);
      if (e.workDate < g.first) g.first = e.workDate;
      if (e.workDate > g.last) g.last = e.workDate;
    } else {
      groups.set(key, { minutes: e.minutes, ids: [e.id], first: e.workDate, last: e.workDate, sample: e });
    }
  }
  const missing: string[] = [];
  const lines: TimeLineGroup[] = [];
  for (const [key, g] of groups) {
    // Allowed layouts never mix rates in one line, so any entry of the group gives its rate.
    const rate = rateOf(method, g.sample, book);
    if (rate === null) {
      missing.push(rateOwnerName(method, g.sample, book));
      continue;
    }
    const taskName = book.tasks.get(g.sample.taskId)?.name ?? 'Task';
    const staffName = book.staff.get(g.sample.employeeId)?.name ?? 'Staff member';
    const name = layout === 'project' ? (book.projectName ?? 'Project') : layout === 'task' ? taskName : layout === 'staff' ? staffName : `${taskName} · ${staffName}`;
    const hours = hoursText(g.minutes);
    const period = layout === 'entry' ? formatDay(g.first) : periodLabel(range.from ?? g.first, range.to ?? g.last);
    lines.push({ key, name, rate, minutes: g.minutes, hours, entryIds: g.ids, description: `${name} — ${hours} hrs (${period})`, first: g.first });
  }
  if (missing.length > 0) throw new MissingRateError(method === 'staff_hours' ? 'staff' : method === 'task_hours' ? 'task' : 'project', [...new Set(missing)].sort((a, b) => a.localeCompare(b)));
  const byName = (a: TimeLineGroup, b: TimeLineGroup) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key);
  return lines.sort(layout === 'entry' ? (a, b) => a.first.localeCompare(b.first) || byName(a, b) : byName);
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

export type ProjectBudgetType = 'none' | 'hours' | 'amount' | 'hours_per_task' | 'hours_per_staff';

/** Budget of one task (hours per task) or one staff member (hours per staff) against the time logged on it. */
export interface BudgetLineUsage {
  /** Task id, or the staff member's employee id. */
  id: string;
  name: string;
  /** Null when this task / person has no budget. */
  budgetMinutes: number | null;
  usedMinutes: number;
  /** budget − used (negative when over budget); null without a budget. */
  remainingMinutes: number | null;
  /** Null without a budget. */
  percent: string | null;
  overBudget: boolean;
}

export interface BudgetUsage {
  type: Exclude<ProjectBudgetType, 'none'>;
  /** Hours budgets: the budgeted time (per task / per staff: the sum of their budgets). */
  budgetMinutes: number | null;
  budgetAmount: string | null;
  usedMinutes: number | null;
  usedAmount: string | null;
  /** budget − used (negative when over budget). */
  remainingMinutes: number | null;
  remainingAmount: string | null;
  percent: string;
  overBudget: boolean;
  /** One line per task (hours_per_task) or staff member (hours_per_staff); empty for the other types. */
  lines: BudgetLineUsage[];
}

/** One task or staff member: its budget (if any) and the minutes logged on it. */
export interface BudgetLineInput {
  id: string;
  name: string;
  budgetMinutes: number | null;
  usedMinutes: number;
}

function minutesUsage(budgetMinutes: number, usedMinutes: number) {
  return {
    budgetMinutes,
    usedMinutes,
    remainingMinutes: budgetMinutes - usedMinutes,
    percent: percentOf(new Decimal(usedMinutes), new Decimal(budgetMinutes)),
    overBudget: usedMinutes > budgetMinutes,
  };
}

/**
 * Budget usage:
 *   hours           — all logged time against the project's budgeted hours;
 *   amount          — what was invoiced (before tax) plus unbilled time at current
 *                     rates, against the budgeted amount (total project cost);
 *   hours_per_task  — time logged on each task against that task's budget; the
 *                     total budget is the sum of the task budgets and the total
 *                     used is all logged time;
 *   hours_per_staff — the same per staff member.
 * Null when there is no budget (or no task / staff member has one).
 */
export function budgetUsage(
  budget: { type: ProjectBudgetType; minutes: number | null; amount: string | null },
  used: { loggedMinutes: number; invoicedAmount: string; unbilledValue: string },
  lines: readonly BudgetLineInput[] = [],
): BudgetUsage | null {
  const none = { budgetAmount: null, usedAmount: null, remainingAmount: null };
  if (budget.type === 'hours' && budget.minutes !== null) {
    return { type: 'hours', ...none, ...minutesUsage(budget.minutes, used.loggedMinutes), lines: [] };
  }
  if (budget.type === 'amount' && budget.amount !== null) {
    const total = dec(budget.amount);
    const spent = dec(used.invoicedAmount).plus(dec(used.unbilledValue));
    return {
      type: 'amount',
      budgetMinutes: null,
      budgetAmount: toAmountString(total),
      usedMinutes: null,
      usedAmount: toAmountString(spent),
      remainingMinutes: null,
      remainingAmount: toAmountString(total.minus(spent)),
      percent: percentOf(spent, total),
      overBudget: spent.gt(total),
      lines: [],
    };
  }
  if (budget.type === 'hours_per_task' || budget.type === 'hours_per_staff') {
    const budgeted = lines.filter((l) => l.budgetMinutes !== null && l.budgetMinutes > 0);
    if (budgeted.length === 0) return null;
    const total = budgeted.reduce((n, l) => n + (l.budgetMinutes ?? 0), 0);
    return {
      type: budget.type,
      ...none,
      ...minutesUsage(total, used.loggedMinutes),
      lines: lines.map((l) =>
        l.budgetMinutes !== null && l.budgetMinutes > 0
          ? { id: l.id, name: l.name, ...minutesUsage(l.budgetMinutes, l.usedMinutes) }
          : { id: l.id, name: l.name, budgetMinutes: null, usedMinutes: l.usedMinutes, remainingMinutes: null, percent: null, overBudget: false },
      ),
    };
  }
  return null;
}
