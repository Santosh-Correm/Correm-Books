/**
 * Weeks of the weekly timesheet (Monday to Sunday), on calendar dates
 * ("YYYY-MM-DD") computed in UTC so no time zone or DST shift can move a day.
 */

const DAY_MS = 86_400_000;

function toUtc(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new RangeError(`not a date: ${iso}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDaysIso(iso: string, days: number): string {
  return fromUtc(toUtc(iso) + days * DAY_MS);
}

/** Monday of the week containing the date. */
export function weekStart(iso: string): string {
  const day = new Date(toUtc(iso)).getUTCDay(); // 0 = Sunday
  return addDaysIso(iso, -((day + 6) % 7));
}

/** The seven dates of the week starting on `monday`. */
export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => addDaysIso(monday, i));
}

export const shiftWeek = (monday: string, weeks: number) => addDaysIso(monday, weeks * 7);

export interface WeekEntry {
  employee: { id: string; name: string };
  workDate: string;
  minutes: number;
}

export interface WeekGrid {
  days: string[];
  rows: { employeeId: string; name: string; minutes: number[]; total: number }[];
  dayTotals: number[];
  total: number;
}

/** Staff × day minutes of one week, with daily and weekly totals; staff ordered by name. Entries outside the week are ignored. */
export function weeklyGrid(entries: readonly WeekEntry[], monday: string): WeekGrid {
  const days = weekDays(monday);
  const index = new Map(days.map((d, i) => [d, i]));
  const rows = new Map<string, { employeeId: string; name: string; minutes: number[]; total: number }>();
  const dayTotals = days.map(() => 0);
  let total = 0;
  for (const e of entries) {
    const i = index.get(e.workDate);
    if (i === undefined) continue;
    let row = rows.get(e.employee.id);
    if (!row) {
      row = { employeeId: e.employee.id, name: e.employee.name, minutes: days.map(() => 0), total: 0 };
      rows.set(e.employee.id, row);
    }
    row.minutes[i] = (row.minutes[i] ?? 0) + e.minutes;
    row.total += e.minutes;
    dayTotals[i] = (dayTotals[i] ?? 0) + e.minutes;
    total += e.minutes;
  }
  return { days, rows: [...rows.values()].sort((a, b) => a.name.localeCompare(b.name) || a.employeeId.localeCompare(b.employeeId)), dayTotals, total };
}
