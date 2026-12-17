/**
 * Conversions between API values and database values.
 * - Calendar dates are "YYYY-MM-DD" in the API and DATE columns in the
 *   database (Prisma represents them as UTC midnight).
 * - Amounts are decimal strings in the API and NUMERIC in the database
 *   (Prisma represents them as Decimal).
 */
import { Decimal, toAmountString } from '../money/money.js';

export function toDbDate(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00.000Z`);
}

export function fromDbDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function fromDbDateOrNull(value: Date | null): string | null {
  return value === null ? null : fromDbDate(value);
}

/** Adds whole days to a calendar date. */
export function addDays(isoDate: string, days: number): string {
  const d = toDbDate(isoDate);
  d.setUTCDate(d.getUTCDate() + days);
  return fromDbDate(d);
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function daysBetween(from: string, to: string): number {
  return Math.round((toDbDate(to).getTime() - toDbDate(from).getTime()) / 86_400_000);
}

/**
 * Structural type of Prisma's Decimal (decimal.js), so this module does not
 * depend on a generated client. Values are converted through their exact
 * string form into common/money's Decimal; Prisma's Decimal is a different
 * class and must never be passed to dec() directly.
 */
export interface DecimalLike {
  toString(): string;
  toFixed(decimalPlaces: number): string;
}

/** Amount for the API, always with 2 decimals (half-up), never "-0.00". */
export function money(value: DecimalLike): string {
  return toAmountString(new Decimal(value.toString()));
}

export function moneyOrNull(value: DecimalLike | null): string | null {
  return value === null ? null : money(value);
}

/** Decimal without trailing zeros (quantities, rates, percentages). */
export function plain(value: DecimalLike): string {
  const s = toAmountString(new Decimal(value.toString()), 6);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
}

export function plainOrNull(value: DecimalLike | null): string | null {
  return value === null ? null : plain(value);
}

/** Today's date in India (the organisation's business day). */
export function todayIst(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** lower(trim(x)) with inner whitespace collapsed: key for case-insensitive uniqueness. */
export function nameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}
