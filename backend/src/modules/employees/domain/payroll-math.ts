import { dec, toAmountString, ZERO, type Decimal } from '../../../common/money/money.js';

/**
 * The ONLY arithmetic of manual payroll: sums of what the user entered.
 * Nothing here (or anywhere in CORREM BOOKS) works out PF, ESI, professional
 * tax, TDS on salary or any other statutory figure.
 */
export type PayComponentKind = 'earning' | 'deduction';

export interface PayComponentAmount {
  kind: PayComponentKind;
  amount: string;
}

export interface PayTotals {
  /** Σ earnings */
  gross: string;
  /** Σ deductions */
  deductions: string;
  /** gross − deductions (may be negative here; callers refuse that) */
  net: string;
}

/** gross = Σ earnings, deductions = Σ deductions, net = gross − deductions (exact decimals, 2 places). */
export function payTotals(components: readonly PayComponentAmount[]): PayTotals {
  let gross: Decimal = ZERO;
  let deductions: Decimal = ZERO;
  for (const c of components) {
    if (c.kind === 'earning') gross = gross.plus(dec(c.amount));
    else deductions = deductions.plus(dec(c.amount));
  }
  return { gross: toAmountString(gross), deductions: toAmountString(deductions), net: toAmountString(gross.minus(deductions)) };
}

/** Totals of a run: the sums of its lines' totals. */
export function runTotals(lines: readonly PayTotals[]): PayTotals {
  let gross: Decimal = ZERO;
  let deductions: Decimal = ZERO;
  for (const l of lines) {
    gross = gross.plus(dec(l.gross));
    deductions = deductions.plus(dec(l.deductions));
  }
  return { gross: toAmountString(gross), deductions: toAmountString(deductions), net: toAmountString(gross.minus(deductions)) };
}

export const isNegative = (amount: string): boolean => dec(amount).isNegative() && !dec(amount).isZero();
export const isPositive = (amount: string): boolean => dec(amount).gt(0);

/** Two inclusive date ranges (YYYY-MM-DD) share at least one day. */
export function periodsOverlap(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/** A component name as stored: trimmed, inner whitespace collapsed. */
export function componentName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}
