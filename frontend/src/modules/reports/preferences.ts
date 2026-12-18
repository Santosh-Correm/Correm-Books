import { usePreferences } from '@/app/providers/preferences';
import { isPeriodPreset, type PeriodPreset } from './periods';

/**
 * Report preferences stored with the user's other preferences in the backend
 * (PUT /settings/preferences/me). Edited in Settings → My preferences.
 */
export const REPORT_PREF_KEYS = {
  defaultPeriod: 'reports.defaultPeriod',
  showAccountCodes: 'reports.showAccountCodes',
} as const;

export const DEFAULT_REPORT_PERIOD: Exclude<PeriodPreset, 'custom'> = 'fy_to_date';

export function useReportPreferences(): { defaultPeriod: Exclude<PeriodPreset, 'custom'>; showAccountCodes: boolean } {
  const prefs = usePreferences().data?.preferences ?? {};
  const period = prefs[REPORT_PREF_KEYS.defaultPeriod];
  const codes = prefs[REPORT_PREF_KEYS.showAccountCodes];
  return {
    defaultPeriod: typeof period === 'string' && isPeriodPreset(period) && period !== 'custom' ? period : DEFAULT_REPORT_PERIOD,
    showAccountCodes: typeof codes === 'boolean' ? codes : true,
  };
}
