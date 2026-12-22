import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId } from 'react';
import { Link } from 'react-router';
import { api, unwrap } from '@/api/client';
import type { components } from '@/api/schema';
import { usePreferences } from '@/app/providers/preferences';
import { useSession } from '@/app/providers/session';
import { useTheme, type ThemeChoice } from '@/app/providers/theme';
import { notify } from '@/components/feedback/toast';
import { PageLoader } from '@/components/layout/page';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DarkIcon, LightIcon, SystemIcon } from '@/constants/icons';
import { cn } from '@/utils/cn';
import { PERIOD_PRESETS } from '@/modules/reports/periods';
import { REPORT_PREF_KEYS, useReportPreferences } from '@/modules/reports/preferences';
import { CheckField } from '../components/fields';
import { SettingsLayout } from '../components/SettingsLayout';

type Prefs = components['schemas']['UserPreferences'];
type PrefValue = string | number | boolean | null;
const KEY = ['preferences', 'me'] as const;

const THEMES: { value: ThemeChoice; label: string; description: string; icon: typeof LightIcon }[] = [
  { value: 'system', label: 'System', description: 'Follow your device setting', icon: SystemIcon },
  { value: 'light', label: 'Light', description: 'Light background', icon: LightIcon },
  { value: 'dark', label: 'Dark', description: 'Dark background', icon: DarkIcon },
];

const storable = (o: Record<string, unknown>): Record<string, PrefValue> =>
  Object.fromEntries(Object.entries(o).filter((e): e is [string, PrefValue] => e[1] === null || ['string', 'number', 'boolean'].includes(typeof e[1])));

/**
 * Saves preferences to the backend (PUT /settings/preferences/me), merged with
 * what is stored, and reports success as well as failure (the shared hook only reports failures).
 */
function useSavePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: { theme?: ThemeChoice; preferences?: Record<string, PrefValue> }) => {
      const current = qc.getQueryData<Prefs>(KEY);
      const theme = patch.theme ?? (current?.theme as ThemeChoice | undefined) ?? 'system';
      return unwrap(api.PUT('/api/v1/settings/preferences/me', { body: { theme, preferences: { ...storable(current?.preferences ?? {}), ...(patch.preferences ?? {}) } } }));
    },
    onSuccess: (data) => { qc.setQueryData(KEY, data); },
  });
}

/** My preferences: theme and report defaults, stored per user and organisation in the backend. */
export default function PreferencesPage() {
  const { can } = useSession();
  const prefs = usePreferences();
  const { theme, setTheme } = useTheme();
  const report = useReportPreferences();
  const save = useSavePreferences();
  // Same query as useOrganisationSettings, but only for roles that may read settings.
  const org = useQuery({ queryKey: ['settings', 'organisation'], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/settings/organisation', { signal })), staleTime: 5 * 60_000, enabled: can('settings', 'view') });
  const periodId = useId();

  if (!prefs.data) return <SettingsLayout title="My preferences"><PageLoader /></SettingsLayout>;

  const chooseTheme = (t: ThemeChoice) => {
    setTheme(t);
    save.mutate({ theme: t }, { onSuccess: () => notify.success('Theme saved'), onError: (e) => notify.error(e, 'Theme applied in this browser only; it could not be saved to your account') });
  };
  const setPref = (key: string, value: PrefValue, message: string) => {
    save.mutate({ preferences: { [key]: value } }, { onSuccess: () => notify.success(message), onError: (e) => notify.error(e, 'Could not save the preference') });
  };

  return (
    <SettingsLayout title="My preferences" description="These follow you to any browser where you sign in to this organisation.">
      <div className="space-y-6">
        <Card>
          <CardHeader title="Theme" description="How CORREM BOOKS looks for you." />
          <CardBody>
            <fieldset>
              <legend className="sr-only">Theme</legend>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {THEMES.map((t) => (
                  <label
                    key={t.value}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-lg border p-4 transition-colors hover:bg-surface-hover has-focus-visible:outline-2 has-focus-visible:outline-ring',
                      theme === t.value ? 'border-accent bg-accent-soft/40' : 'border-border',
                    )}
                  >
                    {/* onClick, not onChange: with no theme saved yet the device default (dark) already shows as chosen, and
                        choosing it must still save it to the account. Arrow keys on radios fire click too. */}
                    <input type="radio" name="theme" value={t.value} checked={theme === t.value} onChange={() => undefined} onClick={() => { chooseTheme(t.value); }} className="sr-only" disabled={save.isPending} />
                    <t.icon className={cn('size-5 shrink-0', theme === t.value ? 'text-accent' : 'text-muted-foreground')} aria-hidden="true" />
                    <span className="min-w-0 text-sm font-medium text-foreground">
                      {t.label}
                      <span className="block text-xs font-normal text-muted-foreground">{t.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Reports" description="Defaults used when you open a report." />
          <CardBody className="space-y-5">
            <div className="flex max-w-sm flex-col gap-1.5">
              <Label htmlFor={periodId}>Default period</Label>
              <NativeSelect
                id={periodId}
                value={report.defaultPeriod}
                disabled={save.isPending}
                onChange={(e) => { setPref(REPORT_PREF_KEYS.defaultPeriod, e.target.value, 'Default report period saved'); }}
              >
                {PERIOD_PRESETS.filter((p) => p.value !== 'custom').map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </NativeSelect>
              <p className="text-xs text-muted-foreground">For reports over a period, such as profit and loss or sales by customer.</p>
            </div>
            <CheckField
              label="Show account codes"
              description="Show codes such as 1100 next to account names in statements and the trial balance."
              checked={report.showAccountCodes}
              disabled={save.isPending}
              onChange={(v) => { setPref(REPORT_PREF_KEYS.showAccountCodes, v, v ? 'Account codes shown in reports' : 'Account codes hidden in reports'); }}
            />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Dates and numbers" description="Set for the whole organisation, not per user." />
          <CardBody className="text-sm text-foreground-secondary">
            {org.data ? (
              <p>
                Date format <span className="font-medium text-foreground">{org.data.dateFormat}</span>, number format <span className="font-medium text-foreground">{org.data.numberLocale}</span>, time zone{' '}
                <span className="font-medium text-foreground">{org.data.timezone}</span>.
              </p>
            ) : (
              <p>The organisation's date and number formats are set in the organisation profile.</p>
            )}
            {can('settings', 'view') && (
              <Link to="/settings/organisation" className="mt-2 inline-block font-medium text-accent hover:underline">Organisation profile</Link>
            )}
          </CardBody>
        </Card>
      </div>
    </SettingsLayout>
  );
}
