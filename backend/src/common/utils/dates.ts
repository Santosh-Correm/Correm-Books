/**
 * Date conventions (suite rule: dates shown like "05 Jan 2026" in IST).
 *  - Accounting dates (invoice date, journal date) are calendar dates: 'YYYY-MM-DD',
 *    stored as PostgreSQL DATE, never shifted by time zone.
 *  - Instants (created_at, audit times) are TIMESTAMPTZ and displayed in Asia/Kolkata.
 */

export const IST_TIME_ZONE = 'Asia/Kolkata';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface CalendarDate {
  year: number;
  month: number; // 1-12
  day: number;
}

export function parseIsoDate(value: string): CalendarDate {
  const m = ISO_DATE_RE.exec(value);
  if (!m) throw new Error(`Invalid date (expected YYYY-MM-DD): ${value}`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new Error(`Invalid calendar date: ${value}`);
  }
  return { year, month, day };
}

export function isValidIsoDate(value: string): boolean {
  try {
    parseIsoDate(value);
    return true;
  } catch {
    return false;
  }
}

/** 'YYYY-MM-DD' -> '05 Jan 2026' (no time-zone conversion: it is a calendar date). */
export function formatCalendarDate(value: string): string {
  const { year, month, day } = parseIsoDate(value);
  return `${String(day).padStart(2, '0')} ${MONTHS[month - 1] ?? ''} ${String(year)}`;
}

/** Instant -> '05 Jan 2026' in IST. */
export function formatInstantDateIst(instant: Date): string {
  return formatCalendarDate(toIstIsoDate(instant));
}

/** Instant -> the IST calendar date 'YYYY-MM-DD' ("today" for an Indian business). */
export function toIstIsoDate(instant: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export interface FinancialYear {
  /** e.g. "2026-27" */
  label: string;
  start: string;
  end: string;
}

/**
 * Financial year containing `date`. India's default starts in April
 * (startMonth = 4): 2026-04-01 .. 2027-03-31 is "2026-27".
 */
export function financialYearOf(date: string, startMonth = 4): FinancialYear {
  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) throw new Error('startMonth must be 1-12');
  const { year, month } = parseIsoDate(date);
  const startYear = month >= startMonth ? year : year - 1;
  const startDate = `${String(startYear)}-${String(startMonth).padStart(2, '0')}-01`;
  const endExclusive = new Date(Date.UTC(startYear + 1, startMonth - 1, 1));
  endExclusive.setUTCDate(endExclusive.getUTCDate() - 1);
  const end = endExclusive.toISOString().slice(0, 10);
  const label = startMonth === 1 ? String(startYear) : `${String(startYear)}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  return { label, start: startDate, end };
}
