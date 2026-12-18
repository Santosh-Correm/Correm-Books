import Decimal from 'decimal.js';

/**
 * Money helpers. Amounts arrive from the backend as decimal strings ("1234.50")
 * and are formatted from the string itself, so no value ever passes through
 * binary floating point. The backend is authoritative for every total; client
 * arithmetic here is only for clearly labelled previews.
 */
Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };

export type Amount = string | Decimal;

export const dec = (v: Amount | null | undefined): Decimal => {
  if (v === null || v === undefined || v === '') return new Decimal(0);
  return v instanceof Decimal ? v : new Decimal(v);
};

/** Groups an integer string the Indian way: 12,34,56,789. */
function groupIndian(int: string): string {
  if (int.length <= 3) return int;
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

function groupInternational(int: string): string {
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface MoneyFormatOptions {
  /** Prefix the currency symbol (₹ for INR). Default true. */
  symbol?: boolean;
  /** Decimal places (default 2). */
  decimals?: number;
  /** "en-IN" (lakh/crore grouping, default) or "en-US" style grouping. */
  locale?: string;
  currency?: string;
}

const SYMBOLS: Record<string, string> = { INR: '₹', USD: '$', EUR: '€', GBP: '£' };

/** Formats an amount exactly: formatMoney("-1234567.5") → "-₹12,34,567.50". */
export function formatMoney(value: Amount | null | undefined, opts: MoneyFormatOptions = {}): string {
  const { symbol = true, decimals = 2, locale = 'en-IN', currency = 'INR' } = opts;
  const d = dec(value).toDecimalPlaces(decimals, Decimal.ROUND_HALF_UP);
  const negative = d.isNegative() && !d.isZero();
  const [int = '0', frac] = d.abs().toFixed(decimals).split('.');
  const grouped = locale === 'en-IN' ? groupIndian(int) : groupInternational(int);
  const sym = symbol ? (SYMBOLS[currency] ?? `${currency} `) : '';
  return `${negative ? '-' : ''}${sym}${grouped}${frac !== undefined ? `.${frac}` : ''}`;
}

/** Formats a plain quantity without trailing zeros: "10.500000" → "10.5". */
export function formatQuantity(value: Amount | null | undefined): string {
  return dec(value).toDecimalPlaces(6).toString();
}

/** Percentage from a decimal string: "18.0000" → "18%". */
export function formatPercent(value: Amount | null | undefined): string {
  return `${dec(value).toDecimalPlaces(4).toString()}%`;
}

/** Sum of amounts as an exact decimal string with 2 places. */
export function sumAmounts(values: readonly (Amount | null | undefined)[]): string {
  return values.reduce<Decimal>((acc, v) => acc.plus(dec(v)), new Decimal(0)).toFixed(2);
}

/** A string the backend accepts as an amount (up to 2 decimals), or null when invalid. */
export function normaliseAmountInput(raw: string): string | null {
  const s = raw.replace(/[,\s₹]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) return null;
  return new Decimal(s).toFixed(2);
}

/** Exact amount string with fixed decimals (form inputs, API bodies). Never via floating point. */
export function toAmount(value: Amount | null | undefined, places = 2): string {
  return dec(value).toFixed(places);
}
