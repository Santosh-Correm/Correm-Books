/**
 * GST return periods. GST returns follow the financial year April–March
 * (whatever the organisation's own accounting year): a monthly filer files a
 * return per calendar month, a quarterly filer (QRMP scheme) per quarter
 * April–June, July–September, October–December and January–March.
 */

export type GstFrequency = 'monthly' | 'quarterly';
export type ReturnPeriodKind = 'month' | 'quarter';

export interface ReturnPeriod {
  from: string;
  to: string;
  kind: ReturnPeriodKind;
  /** e.g. "November 2026" or "Oct–Dec 2026". */
  label: string;
  /** Return period as the GST offline tool writes it: MMYYYY of the period's last month. */
  fp: string;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
/** First months of the GST quarters. */
const QUARTER_STARTS: readonly number[] = [4, 7, 10, 1];

const pad2 = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${pad2(m)}-${pad2(d)}`;

/** Days in a calendar month (month 1-12). */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Last day of the month of a YYYY-MM-DD date. */
export function monthEndOf(date: string): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return iso(y, m, daysInMonth(y, m));
}

function monthPeriod(y: number, m: number): ReturnPeriod {
  return { from: iso(y, m, 1), to: iso(y, m, daysInMonth(y, m)), kind: 'month', label: `${MONTHS[m - 1] ?? ''} ${String(y)}`, fp: `${pad2(m)}${String(y)}` };
}

function quarterPeriod(y: number, startMonth: number): ReturnPeriod {
  const endMonth = startMonth + 2;
  return {
    from: iso(y, startMonth, 1),
    to: iso(y, endMonth, daysInMonth(y, endMonth)),
    kind: 'quarter',
    label: `${SHORT[startMonth - 1] ?? ''}–${SHORT[endMonth - 1] ?? ''} ${String(y)}`,
    fp: `${pad2(endMonth)}${String(y)}`,
  };
}

/**
 * The return period from..to, when it is exactly one calendar month or one GST
 * quarter; null otherwise (a return cannot be prepared for arbitrary dates).
 */
export function parseReturnPeriod(from: string, to: string): ReturnPeriod | null {
  if (!/^\d{4}-\d{2}-01$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const y = Number(from.slice(0, 4));
  const m = Number(from.slice(5, 7));
  if (m < 1 || m > 12 || y < 2017) return null;
  const month = monthPeriod(y, m);
  if (to === month.to) return month;
  if (QUARTER_STARTS.includes(m)) {
    const quarter = quarterPeriod(y, m);
    if (to === quarter.to) return quarter;
  }
  return null;
}

/** Start year of the GST financial year (April–March) containing a date: 2026-02-10 → 2025. */
export function gstFinancialYearOf(date: string): number {
  const y = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 4 ? y : y - 1;
}

/** The return periods of the financial year starting in April of `fyStartYear`. */
export function periodsOfFinancialYear(fyStartYear: number, frequency: GstFrequency): ReturnPeriod[] {
  if (frequency === 'quarterly') return QUARTER_STARTS.map((m) => quarterPeriod(m === 1 ? fyStartYear + 1 : fyStartYear, m));
  return [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map((m) => monthPeriod(m <= 3 ? fyStartYear + 1 : fyStartYear, m));
}

/** The return period (month or quarter) that contains a date. */
export function periodContaining(date: string, frequency: GstFrequency): ReturnPeriod {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  if (frequency === 'monthly') return monthPeriod(y, m);
  const start = m >= 10 ? 10 : m >= 7 ? 7 : m >= 4 ? 4 : 1;
  return quarterPeriod(y, start);
}

/** "2026-11-05" → "05-11-2026" (GSTR-1 offline JSON dates). */
export const gstr1Date = (date: string) => `${date.slice(8, 10)}-${date.slice(5, 7)}-${date.slice(0, 4)}`;

/** "2026-11-05" → "05/11/2026" (e-invoice JSON dates). */
export const eInvoiceDate = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
