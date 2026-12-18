import { financialYear, toIsoDate } from '@/utils/dates';

/** Date-range presets for period reports (Zoho-style). Ranges are computed in the browser's calendar. */
export const PERIOD_PRESETS = [
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'this_quarter', label: 'This quarter' },
  { value: 'last_quarter', label: 'Last quarter' },
  { value: 'fy_to_date', label: 'Financial year to date' },
  { value: 'this_fy', label: 'This financial year' },
  { value: 'last_fy', label: 'Last financial year' },
  { value: 'custom', label: 'Custom dates' },
] as const;
export type PeriodPreset = (typeof PERIOD_PRESETS)[number]['value'];

/** "As of" presets for point-in-time reports. */
export const AS_OF_PRESETS = [
  { value: 'today', label: 'Today' },
  { value: 'end_last_month', label: 'End of last month' },
  { value: 'end_last_quarter', label: 'End of last quarter' },
  { value: 'end_last_fy', label: 'End of last financial year' },
  { value: 'custom', label: 'Custom date' },
] as const;
export type AsOfPreset = (typeof AS_OF_PRESETS)[number]['value'];

export const isPeriodPreset = (v: string | null | undefined): v is PeriodPreset => PERIOD_PRESETS.some((p) => p.value === v);
export const isAsOfPreset = (v: string | null | undefined): v is AsOfPreset => AS_OF_PRESETS.some((p) => p.value === v);

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (v: string | null | undefined): v is string => !!v && ISO_DATE.test(v) && !Number.isNaN(new Date(`${v}T00:00:00`).getTime());

/** First month (0-based, may be negative or > 11 — Date normalises it) of the financial quarter containing `d`. */
function quarterStartMonth(d: Date, fyStartMonth: number): number {
  const m = d.getMonth();
  const sinceFyStart = (m - (fyStartMonth - 1) + 12) % 12;
  return m - (sinceFyStart % 3);
}

/** The from/to dates of a period preset. Quarters follow the financial year (April–June, … for an April year). */
export function periodRange(preset: Exclude<PeriodPreset, 'custom'>, fyStartMonth: number, today = new Date()): { from: string; to: string } {
  const y = today.getFullYear();
  const m = today.getMonth();
  switch (preset) {
    case 'this_month':
      return { from: toIsoDate(new Date(y, m, 1)), to: toIsoDate(new Date(y, m + 1, 0)) };
    case 'last_month':
      return { from: toIsoDate(new Date(y, m - 1, 1)), to: toIsoDate(new Date(y, m, 0)) };
    case 'this_quarter': {
      const q = quarterStartMonth(today, fyStartMonth);
      return { from: toIsoDate(new Date(y, q, 1)), to: toIsoDate(new Date(y, q + 3, 0)) };
    }
    case 'last_quarter': {
      const q = quarterStartMonth(today, fyStartMonth) - 3;
      return { from: toIsoDate(new Date(y, q, 1)), to: toIsoDate(new Date(y, q + 3, 0)) };
    }
    case 'fy_to_date':
      return { from: financialYear(today, fyStartMonth).from, to: toIsoDate(today) };
    case 'this_fy': {
      const fy = financialYear(today, fyStartMonth);
      return { from: fy.from, to: fy.to };
    }
    case 'last_fy': {
      const fy = financialYear(new Date(y - 1, m, Math.min(today.getDate(), 28)), fyStartMonth);
      return { from: fy.from, to: fy.to };
    }
  }
}

/** The date of an "as of" preset. */
export function asOfDate(preset: Exclude<AsOfPreset, 'custom'>, fyStartMonth: number, today = new Date()): string {
  const y = today.getFullYear();
  const m = today.getMonth();
  switch (preset) {
    case 'today':
      return toIsoDate(today);
    case 'end_last_month':
      return toIsoDate(new Date(y, m, 0));
    case 'end_last_quarter':
      return toIsoDate(new Date(y, quarterStartMonth(today, fyStartMonth), 0));
    case 'end_last_fy': {
      const fy = financialYear(today, fyStartMonth);
      const start = new Date(`${fy.from}T00:00:00`);
      return toIsoDate(new Date(start.getFullYear(), start.getMonth(), 0));
    }
  }
}

/** Start of the financial year that contains an ISO date (the backend's default "from"). */
export function fyStartOf(date: string, fyStartMonth: number): string {
  return financialYear(new Date(`${date}T00:00:00`), fyStartMonth).from;
}

export const periodLabel = (p: string) => PERIOD_PRESETS.find((x) => x.value === p)?.label ?? p;
export const asOfLabel = (p: string) => AS_OF_PRESETS.find((x) => x.value === p)?.label ?? p;
