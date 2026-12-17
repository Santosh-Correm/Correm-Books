import { Decimal as DecimalJs } from 'decimal.js';

/**
 * Exact decimal arithmetic for money, quantities and rates.
 *
 * Rules (see docs/architecture/LLD.md §Money):
 *  - Amounts travel through the API as strings ("59000.00") and are stored as
 *    PostgreSQL NUMERIC. JavaScript numbers are never accepted as amounts.
 *  - All arithmetic uses this module. Rounding is ROUND_HALF_UP to the currency
 *    scale (2 for INR) and happens only where a document rule says so.
 */
export const Decimal = DecimalJs.clone({ precision: 40, rounding: DecimalJs.ROUND_HALF_UP, toExpNeg: -40, toExpPos: 40 });
export type Decimal = InstanceType<typeof Decimal>;

/** Up to 15 integer digits and up to 6 decimals, optional leading minus. */
export const DECIMAL_STRING_RE = /^-?(0|[1-9]\d{0,14})(\.\d{1,6})?$/;
/** Money input: up to 2 decimals (paise). */
export const MONEY_STRING_RE = /^-?(0|[1-9]\d{0,14})(\.\d{1,2})?$/;

export class InvalidAmountError extends Error {
  constructor(value: unknown) {
    super(`Invalid decimal amount: ${typeof value === 'string' ? JSON.stringify(value) : typeof value}`);
    this.name = 'InvalidAmountError';
  }
}

/** Parses a decimal string. Numbers are rejected on purpose: they may already have lost precision. */
export function dec(value: string | Decimal): Decimal {
  if (value instanceof Decimal) return value;
  if (typeof value !== 'string' || !DECIMAL_STRING_RE.test(value)) throw new InvalidAmountError(value);
  return new Decimal(value);
}

export const ZERO = new Decimal(0);

export function roundTo(value: Decimal, scale = 2): Decimal {
  return value.toDecimalPlaces(scale, Decimal.ROUND_HALF_UP);
}

/** Fixed-scale string for the API and NUMERIC columns, e.g. "59000.00". Never returns "-0.00". */
export function toAmountString(value: Decimal, scale = 2): string {
  const rounded = roundTo(value, scale);
  return (rounded.isZero() ? ZERO : rounded).toFixed(scale);
}

export function sum(values: readonly (string | Decimal)[]): Decimal {
  return values.reduce<Decimal>((acc, v) => acc.plus(dec(v)), ZERO);
}

/**
 * Splits `total` across `weights` proportionally so the parts add up exactly to
 * `total` at `scale` (largest-remainder method). Used for spreading discounts,
 * charges or payments across lines.
 */
export function allocate(total: string | Decimal, weights: readonly (string | Decimal)[], scale = 2): Decimal[] {
  const t = roundTo(dec(total), scale);
  const w = weights.map((x) => dec(x));
  if (w.some((x) => x.isNegative())) throw new Error('allocate: weights must not be negative');
  const weightSum = w.reduce<Decimal>((a, b) => a.plus(b), ZERO);
  if (w.length === 0) return [];
  if (weightSum.isZero()) {
    // No basis for proportion: put everything on the first part.
    return w.map((_, i) => (i === 0 ? t : ZERO));
  }
  const unit = new Decimal(1).dividedBy(new Decimal(10).pow(scale));
  const raw = w.map((x) => t.times(x).dividedBy(weightSum));
  const floored = raw.map((r) => r.toDecimalPlaces(scale, t.isNegative() ? Decimal.ROUND_UP : Decimal.ROUND_DOWN));
  let remainder = t.minus(floored.reduce<Decimal>((a, b) => a.plus(b), ZERO));
  const order = raw
    .map((r, i) => ({ i, frac: r.minus(floored[i] ?? ZERO).abs() }))
    .sort((a, b) => b.frac.comparedTo(a.frac) || a.i - b.i);
  const step = remainder.isNegative() ? unit.negated() : unit;
  for (const { i } of order) {
    if (remainder.isZero()) break;
    floored[i] = (floored[i] ?? ZERO).plus(step);
    remainder = remainder.minus(step);
  }
  return floored;
}

/**
 * Intra-state GST: the tax is split into CGST and SGST halves. The halves must
 * add back to the total exactly, so the second half absorbs the odd paisa.
 */
export function splitIntraStateTax(taxAmount: string | Decimal, scale = 2): { cgst: Decimal; sgst: Decimal } {
  const total = roundTo(dec(taxAmount), scale);
  const cgst = roundTo(total.dividedBy(2), scale);
  return { cgst, sgst: total.minus(cgst) };
}

/** Indian digit grouping: 1,00,000.00 */
function groupIndian(integerDigits: string): string {
  if (integerDigits.length <= 3) return integerDigits;
  const last3 = integerDigits.slice(-3);
  const rest = integerDigits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

/** Formats an INR amount as "₹1,00,000.00" (or "-₹1,250.50"). */
export function formatInr(value: string | Decimal, opts: { decimals?: number; symbol?: boolean } = {}): string {
  const scale = opts.decimals ?? 2;
  const fixed = toAmountString(dec(value), scale);
  const negative = fixed.startsWith('-');
  const [intPart = '0', frac] = (negative ? fixed.slice(1) : fixed).split('.');
  const body = groupIndian(intPart) + (frac ? `.${frac}` : '');
  return `${negative ? '-' : ''}${opts.symbol === false ? '' : '₹'}${body}`;
}
