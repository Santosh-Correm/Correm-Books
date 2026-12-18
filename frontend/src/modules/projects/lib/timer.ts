/**
 * The time-tracking timer (like Zoho's): only the start time is kept, in
 * localStorage under a per-user key, so a running timer survives reloads.
 * Nothing else (no tokens, no personal data) is stored.
 */

export const TIMER_LIMIT_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;

export const timerStorageKey = (userId: string) => `cb.timer.${userId}`;

/** The stored start time (epoch ms), or null when missing or not a sane timestamp. */
export function parseTimerStart(raw: string | null, now: number): number | null {
  if (raw === null || !/^\d{1,15}$/.test(raw)) return null;
  const start = Number(raw);
  // A start in the future (clock changed) is not trusted.
  if (!Number.isSafeInteger(start) || start <= 0 || start > now + MINUTE_MS) return null;
  return start;
}

/** Milliseconds run so far, capped at 24 hours. */
export function elapsedMs(start: number, now: number): number {
  return Math.min(Math.max(0, now - start), TIMER_LIMIT_MS);
}

export const reachedLimit = (start: number, now: number) => now - start >= TIMER_LIMIT_MS;

/** Minutes to log for a stopped timer: rounded UP to the next whole minute, at least 1, at most 24 hours. */
export function minutesToLog(ms: number): number {
  return Math.min(1440, Math.max(1, Math.ceil(Math.max(0, ms) / MINUTE_MS)));
}

/** "hh:mm:ss" of the running clock. */
export function formatClock(ms: number): string {
  const total = Math.floor(Math.max(0, ms) / 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(total / 3600))}:${p(Math.floor((total % 3600) / 60))}:${p(total % 60)}`;
}

/** Whole minutes for the once-a-minute screen-reader announcement. */
export const announcedMinutes = (ms: number) => Math.floor(Math.max(0, ms) / MINUTE_MS);
