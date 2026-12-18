/**
 * Durations of logged time. The backend stores whole minutes; people type
 * "h:mm" (1:30), decimal hours (1.5) or "1h 30m". Everything here is integer
 * arithmetic on the typed digits — no floating point.
 */

export const MINUTES_PER_DAY = 1440;

/** Half-up rounding of a / b for non-negative integers. */
const roundDiv = (a: number, b: number) => Math.floor((2 * a + b) / (2 * b));

/**
 * Whole minutes of a typed duration, or null when it cannot be read:
 *   "1:30" → 90 · "0:05" → 5 · "2" → 120 · "1.5" → 90 · ".25" → 15 · "1.33" → 80 (79.8, rounded) ·
 *   "1h 30m" → 90 · "45m" → 45 · "2h" → 120.
 * Decimal hours are rounded half-up to the nearest minute.
 */
export function parseDuration(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  let m = /^(\d{1,6}):([0-5]\d)$/.exec(s);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = /^(\d{0,6})(?:[.,](\d{1,4}))?$/.exec(s);
  if (m && (m[1] || m[2])) {
    const whole = Number(m[1] || '0');
    const frac = m[2] ?? '';
    const fracMinutes = frac ? roundDiv(Number(frac) * 60, 10 ** frac.length) : 0;
    return whole * 60 + fracMinutes;
  }
  m = /^(?:(\d{1,6})\s*h(?:rs?|ours?)?)?\s*(?:(\d{1,4})\s*m(?:in(?:ute)?s?)?)?$/.exec(s);
  if (m && (m[1] || m[2])) return Number(m[1] || '0') * 60 + Number(m[2] || '0');
  return null;
}

/** Why a typed duration of ONE time entry is not acceptable, or null when it is (1 minute to 24 hours). */
export function entryDurationProblem(raw: string): string | null {
  if (!raw.trim()) return 'Enter the time spent, e.g. 1:30 or 1.5';
  const minutes = parseDuration(raw);
  if (minutes === null) return 'Use hours and minutes (1:30) or decimal hours (1.5)';
  if (minutes < 1) return 'Enter at least 1 minute';
  if (minutes > MINUTES_PER_DAY) return 'One entry cannot be more than 24 hours';
  return null;
}

/** 90 → "1:30", 5 → "0:05" (Zoho's hh:mm). */
export function formatMinutes(minutes: number): string {
  const sign = minutes < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minutes));
  return `${sign}${String(Math.floor(abs / 60))}:${String(abs % 60).padStart(2, '0')}`;
}

/** 740 → "12.33": hours to 2 decimals, half-up, exactly as invoice quantities are computed. */
export function decimalHours(minutes: number): string {
  const hundredths = roundDiv(Math.max(0, Math.trunc(minutes)) * 100, 60);
  return `${String(Math.floor(hundredths / 100))}.${String(hundredths % 100).padStart(2, '0')}`;
}

/** 90 → "1 h 30 min", 45 → "45 min", 120 → "2 h" (for previews and screen readers). */
export function describeMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${String(m)} min`;
  return m === 0 ? `${String(h)} h` : `${String(h)} h ${String(m)} min`;
}
