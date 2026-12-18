import { parseIsoDate } from '../../common/utils/dates.js';

/**
 * Schedules of recurring profiles (recurring invoices and recurring bills).
 *
 * Every occurrence is computed from the start date (the anchor), never from
 * the previous occurrence, so month-end dates do not drift: a profile that
 * starts on 31 Jan and repeats monthly runs on 28/29 Feb, 31 Mar, 30 Apr, …
 * A yearly profile that starts on 29 Feb runs on 28 Feb in other years.
 * Pure calendar arithmetic on 'YYYY-MM-DD' strings (no time zones).
 */

export type RecurrenceUnit = 'week' | 'month' | 'year';

export interface Recurrence {
  /** First occurrence, 'YYYY-MM-DD'. */
  start: string;
  unit: RecurrenceUnit;
  /** Repeat every `interval` units (1 = every week / month / year). */
  interval: number;
  /** Last date an occurrence may fall on (inclusive); null = never ends. */
  end?: string | null;
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');
const iso = (y: number, m: number, d: number) => `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

function assertSchedule(r: Recurrence): void {
  if (!Number.isInteger(r.interval) || r.interval < 1 || r.interval > 99) throw new Error('interval must be a whole number from 1 to 99');
  parseIsoDate(r.start);
  if (r.end != null && r.end < r.start) throw new Error('the end date is before the start date');
}

/** The n-th occurrence (0 = the start date), ignoring the end date. */
export function occurrenceAt(r: Recurrence, n: number): string {
  assertSchedule(r);
  if (!Number.isInteger(n) || n < 0) throw new Error('n must be a non-negative whole number');
  const s = parseIsoDate(r.start);
  if (r.unit === 'week') {
    const d = new Date(Date.UTC(s.year, s.month - 1, s.day + 7 * r.interval * n));
    return iso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const months = (r.unit === 'month' ? 1 : 12) * r.interval * n;
  const total = s.year * 12 + (s.month - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  return iso(year, month, Math.min(s.day, daysInMonth(year, month)));
}

/** Rough count of whole steps between the start and `date` (never too high). */
function stepsBefore(r: Recurrence, date: string): number {
  const s = parseIsoDate(r.start);
  const d = parseIsoDate(date);
  if (r.unit === 'week') {
    const days = (Date.UTC(d.year, d.month - 1, d.day) - Date.UTC(s.year, s.month - 1, s.day)) / 86_400_000;
    return Math.max(0, Math.floor(days / (7 * r.interval)) - 1);
  }
  const months = (d.year - s.year) * 12 + (d.month - s.month);
  return Math.max(0, Math.floor(months / ((r.unit === 'month' ? 1 : 12) * r.interval)) - 1);
}

/**
 * The first occurrence on or after `date` (or strictly after it), or null
 * when the schedule has ended by then.
 */
export function nextOccurrence(r: Recurrence, date: string, opts: { strictlyAfter?: boolean } = {}): string | null {
  assertSchedule(r);
  parseIsoDate(date);
  let n = date <= r.start ? 0 : stepsBefore(r, date);
  for (;;) {
    const occ = occurrenceAt(r, n);
    if (r.end != null && occ > r.end) return null;
    if (opts.strictlyAfter ? occ > date : occ >= date) return occ;
    n += 1;
  }
}

/** Every occurrence from `from` to `to` (both inclusive), at most `limit` of them, oldest first. */
export function occurrencesBetween(r: Recurrence, from: string, to: string, limit: number): string[] {
  const out: string[] = [];
  if (to < from || limit < 1) return out;
  let next = nextOccurrence(r, from);
  while (next !== null && next <= to && out.length < limit) {
    out.push(next);
    next = nextOccurrence(r, next, { strictlyAfter: true });
  }
  return out;
}

/** "Every month", "Every 2 weeks", … for messages and audit records. */
export function describeRecurrence(unit: RecurrenceUnit, interval: number): string {
  return interval === 1 ? `Every ${unit}` : `Every ${String(interval)} ${unit}s`;
}
