import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap, unwrapEmpty } from '@/api/client';
import type { components } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { SignOutIcon, SystemIcon } from '@/constants/icons';
import { formatDateTime, formatRelative } from '@/utils/dates';

type UserSession = components['schemas']['Session'];
const KEY = ['sessions'] as const;
/** Sessions shown before "Show all" (the current one is always first). */
const INITIAL = 10;

/** "Chrome on Windows" from a user-agent string (display only). */
export function describeAgent(ua: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /^curl\//i.test(ua) ? 'Command-line client' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

export const AUTH_METHOD_LABELS: Record<string, string> = { sso: 'Correm Suite sign-in', dev: 'Development sign-in' };

/** My active sessions in this organisation (GET /sessions) with remote sign-out (DELETE /sessions/{id}). */
export function SessionsCard() {
  const { me } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => unwrap(api.GET('/api/v1/sessions', { signal })) });
  const [ending, setEnding] = useState<UserSession | null>(null);
  const [showAll, setShowAll] = useState(false);
  const end = useMutation({
    mutationFn: (s: UserSession) => unwrapEmpty(api.DELETE('/api/v1/sessions/{id}', { params: { path: { id: s.id } } })),
    onSuccess: (_d, s) => {
      qc.setQueryData<UserSession[]>(KEY, (list) => list?.filter((x) => x.id !== s.id));
      void qc.invalidateQueries({ queryKey: KEY });
      notify.success('Session signed out', describeAgent(s.userAgent));
      setEnding(null);
    },
    onError: (err) => {
      notify.error(err, 'Could not sign out that session');
      setEnding(null);
      void qc.invalidateQueries({ queryKey: KEY });
    },
  });
  const isCurrent = (s: UserSession) => s.current || s.id === me.session.id;
  const sessions = [...(q.data ?? [])].sort((a, b) => Number(isCurrent(b)) - Number(isCurrent(a)) || b.lastSeenAt.localeCompare(a.lastSeenAt));

  return (
    <Card>
      <CardHeader title="My sessions" description={`Where you are signed in to ${me.organisation.name}. Sign out any session you do not recognise.`} />
      <CardBody>
        {q.isPending && <Skeleton className="h-24 w-full" />}
        {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
        {q.data?.length === 0 && <EmptyState title="No active sessions" className="py-6" />}
        {sessions.length > 0 && (
          <ul className="divide-y divide-border" aria-label="Active sessions">
            {(showAll ? sessions : sessions.slice(0, INITIAL)).map((s) => {
              const current = isCurrent(s);
              return (
                <li key={s.id} className="flex flex-wrap items-center gap-4 py-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-hover text-muted-foreground" aria-hidden="true">
                    <SystemIcon className="size-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                      {describeAgent(s.userAgent)}
                      {current && <Badge tone="success">This session</Badge>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {s.ip ?? 'Unknown IP'} · {AUTH_METHOD_LABELS[s.authMethod] ?? s.authMethod} · signed in {formatDateTime(s.createdAt)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Last active <time dateTime={s.lastSeenAt}>{formatRelative(s.lastSeenAt)}</time> · ends if idle after <time dateTime={s.idleExpiresAt}>{formatDateTime(s.idleExpiresAt)}</time>
                    </p>
                    {s.userAgent && <p className="mt-0.5 truncate text-xs text-muted-foreground" title={s.userAgent}>{s.userAgent}</p>}
                  </div>
                  {current ? (
                    <span className="text-xs text-muted-foreground">Use “Sign out” in your account menu</span>
                  ) : (
                    <Button variant="outline" size="sm" icon={<SignOutIcon />} onClick={() => { setEnding(s); }} aria-label={`Sign out ${describeAgent(s.userAgent)}, last active ${formatRelative(s.lastSeenAt)}`}>
                      Sign out
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {sessions.length > INITIAL && (
          <div className="border-t border-border pt-3">
            <Button variant="ghost" size="sm" aria-expanded={showAll} onClick={() => { setShowAll((v) => !v); }}>
              {showAll ? 'Show fewer sessions' : `Show all ${sessions.length} sessions`}
            </Button>
          </div>
        )}
      </CardBody>
      <ConfirmDialog
        open={!!ending}
        onOpenChange={(o) => { if (!o) setEnding(null); }}
        title="Sign out this session?"
        description={
          ending && (
            <>
              <p>
                {describeAgent(ending.userAgent)} ({ending.ip ?? 'unknown IP'}), last active {formatRelative(ending.lastSeenAt)}, will be signed out of {me.organisation.name} straight away.
              </p>
              <p className="mt-2">Anything unsaved in that browser is lost. Signing in again needs Correm Suite.</p>
            </>
          )
        }
        confirmLabel="Sign out session"
        pending={end.isPending}
        onConfirm={() => { if (ending) end.mutate(ending); }}
      />
    </Card>
  );
}
