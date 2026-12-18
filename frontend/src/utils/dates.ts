import { format, formatDistanceToNowStrict, isValid, parseISO } from 'date-fns';

/**
 * Date helpers. Business dates from the backend are calendar dates ("2026-12-17")
 * and are formatted without any time-zone shift; timestamps are shown in the
 * browser's local time (IST for users in India).
 */
function parseDateOnly(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isValid(d) ? d : null;
}

/** "2026-12-17" → "17 Dec 2026" (HRMS style). */
export function formatDate(value: string | null | undefined, pattern = 'd MMM yyyy'): string {
  if (!value) return '—';
  const d = parseDateOnly(value) ?? parseISO(value);
  return isValid(d) ? format(d, pattern) : '—';
}

/** ISO timestamp → "17 Dec 2026, 5:51 PM". */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = parseISO(value);
  return isValid(d) ? format(d, 'd MMM yyyy, h:mm a') : '—';
}

export function formatRelative(value: string | null | undefined): string {
  if (!value) return '—';
  const d = parseISO(value);
  return isValid(d) ? `${formatDistanceToNowStrict(d)} ago` : '—';
}

/** Today's date as the backend expects it ("YYYY-MM-DD", local calendar). */
export function todayIso(now = new Date()): string {
  return format(now, 'yyyy-MM-dd');
}

export function toIsoDate(d: Date): string {
  return format(d, 'yyyy-MM-dd');
}

/** Indian-style financial year containing `date`, given the start month (1–12). FY 2026-27 → { from: 2026-04-01, to: 2027-03-31 }. */
export function financialYear(date = new Date(), startMonth = 4): { label: string; from: string; to: string } {
  const y = date.getMonth() + 1 >= startMonth ? date.getFullYear() : date.getFullYear() - 1;
  const from = new Date(y, startMonth - 1, 1);
  const to = new Date(y + 1, startMonth - 1, 0);
  const label = startMonth === 1 ? `FY ${String(y)}` : `FY ${String(y)}-${String((y + 1) % 100).padStart(2, '0')}`;
  return { label, from: toIsoDate(from), to: toIsoDate(to) };
}

/** "Good morning / afternoon / evening" from the local hour. */
export function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}
