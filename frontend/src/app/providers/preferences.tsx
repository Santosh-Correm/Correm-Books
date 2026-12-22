import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { api, unwrap } from '@/api/client';
import type { components } from '@/api/schema';
import { notify } from '@/components/feedback/toast';
import { useTheme, type ThemeChoice } from './theme';

type Prefs = components['schemas']['UserPreferences'];
const KEY = ['preferences', 'me'] as const;

/**
 * The user's preferences live in the backend (PUT /settings/preferences/me), so
 * they follow the user across browsers. Theme and sidebar state are kept in step.
 */
export function usePreferences() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => unwrap(api.GET('/api/v1/settings/preferences/me', { signal })), staleTime: 10 * 60_000 });
  const m = useMutation({
    mutationFn: (body: { theme: ThemeChoice; preferences: Record<string, string | number | boolean | null> }) =>
      unwrap(api.PUT('/api/v1/settings/preferences/me', { body })),
    onSuccess: (data) => { qc.setQueryData(KEY, data); },
    // Callers apply the change locally first; say so when it did not reach the account.
    onError: (err) => { notify.error(err, 'Applied in this browser only: your preference could not be saved to your account'); },
  });
  const save = useCallback(
    (patch: { theme?: ThemeChoice; preferences?: Record<string, string | number | boolean | null> }) => {
      const current = qc.getQueryData<Prefs>(KEY);
      m.mutate({
        theme: patch.theme ?? (current?.theme as ThemeChoice | undefined) ?? 'system',
        preferences: { ...((current?.preferences ?? {}) as Record<string, string | number | boolean | null>), ...(patch.preferences ?? {}) },
      });
    },
    [m, qc],
  );
  return { data: q.data, save, saving: m.isPending };
}

/** Applies the theme stored in the backend once it has loaded (the local copy only avoids a flash). */
export function useSyncThemeFromPreferences() {
  const { data } = usePreferences();
  const { theme, setTheme } = useTheme();
  const applied = useRef(false);
  useEffect(() => {
    if (applied.current || !data) return;
    applied.current = true;
    const t = data.theme as ThemeChoice;
    // "system" is also what the server reports when the account has no choice yet: then the device's
    // own mode (dark unless chosen) stays, as the checklist asks.
    if (t === 'system') return;
    if (t !== theme) setTheme(t);
  }, [data, theme, setTheme]);
}
