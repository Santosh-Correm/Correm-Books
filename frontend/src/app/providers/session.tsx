import { useQuery } from '@tanstack/react-query';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { api, unwrap } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { components } from '@/api/schema';
import { FullPageError, FullPageLoader } from '@/components/feedback/full-page';
import { hasPermission, type Action, type Resource } from '@/utils/permissions';

export type Me = components['schemas']['Me'];

export interface Session {
  me: Me;
  can: (resource: Resource, action: Action) => boolean;
}

const SessionContext = createContext<Session | null>(null);

export const meQueryKey = ['me'] as const;

export function useMeQuery() {
  return useQuery({
    queryKey: meQueryKey,
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/me', { signal })),
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/**
 * Loads the signed-in user (GET /me). Without a session the backend answers 401
 * and the API client sends the browser to the suite sign-in, so this never
 * renders app data for an unknown user.
 */
export function SessionGate({ children }: { children: ReactNode }) {
  const q = useMeQuery();
  const session = useMemo<Session | null>(
    () => (q.data ? { me: q.data, can: (r, a) => hasPermission(q.data.permissions, r, a) } : null),
    [q.data],
  );
  if (q.isPending) return <FullPageLoader label="Loading CORREM BOOKS" />;
  if (q.error) {
    if (q.error instanceof ApiError && (q.error.status === 401 || q.error.code === 'NO_ACCESS' || q.error.status === 410)) {
      return <FullPageLoader label="Redirecting to sign in" />;
    }
    return <FullPageError error={q.error} onRetry={() => void q.refetch()} />;
  }
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession() must be used inside <SessionGate>');
  return s;
}

/** `can(resource, action)` for hiding or disabling actions; the backend checks every call again. */
export function useCan(): Session['can'] {
  return useSession().can;
}

/** For tests and stories: provide a session without fetching. */
export function SessionProvider({ value, children }: { value: Session; children: ReactNode }) {
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
