import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api, unwrap } from '@/api/client';
import { ApiError } from '@/api/errors';
import { InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/input';
import { SignInIcon } from '@/constants/icons';
import { AuthLayout } from '@/layouts/AuthLayout';
import { errorMessage } from '@/api/errors';

/**
 * Development-only sign-in with the backend's fixture users. The backend serves
 * these endpoints only with AUTH_MODE=dev (never in production), so in every
 * shared environment this page just explains that sign-in happens in Correm Suite.
 */
/** Only same-site paths are followed after sign-in (never another site). */
function safeReturnTo(path: string): string {
  return path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/\\') ? path : '/dashboard';
}

export default function DevSignInPage() {
  const [params] = useSearchParams();
  const returnTo = params.get('returnTo') ?? '/dashboard';
  const fixtures = useQuery({ queryKey: ['dev-fixtures'], queryFn: ({ signal }) => unwrap(api.GET('/api/auth/dev/fixtures', { signal })), retry: false });
  const [user, setUser] = useState('');
  const [org, setOrg] = useState('');
  const login = useMutation({
    mutationFn: () => unwrap(api.POST('/api/auth/dev/login', { body: { user, organisation: org } })),
    onSuccess: () => { window.location.assign(safeReturnTo(returnTo)); },
  });

  if (fixtures.error) {
    const notDev = fixtures.error instanceof ApiError && (fixtures.error.status === 404 || fixtures.error.status === 403);
    return (
      <AuthLayout title="Sign in" subtitle="Use your Correm Suite account.">
        {notDev ? (
          <>
            <p className="text-base">CORREM BOOKS has no password of its own: you sign in once in Correm Suite and open Books from there.</p>
            <Button
              size="lg"
              className="mt-6 h-12 w-full text-base"
              onClick={() => { window.location.assign(`/api/auth/sso/start?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`); }}
            >
              <SignInIcon className="size-5" aria-hidden="true" />
              Continue with Correm Suite
            </Button>
          </>
        ) : (
          <InlineAlert tone="danger">{errorMessage(fixtures.error)}</InlineAlert>
        )}
      </AuthLayout>
    );
  }

  const users = fixtures.data?.users ?? [];
  const orgs = fixtures.data?.organisations ?? [];
  const selectedUser = users.find((u) => u.key === user);
  const memberOrgs = selectedUser ? orgs.filter((o) => (selectedUser.memberships as { platformOrgId?: string }[]).some((m) => m.platformOrgId === o.platformOrgId)) : orgs;

  return (
    <AuthLayout title="Sign in" subtitle="Development sign-in: choose a test user and organisation.">
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          login.mutate();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="dev-user" required className="text-base">
            Test user
          </Label>
          <NativeSelect id="dev-user" className="h-12 text-base" value={user} onChange={(e) => { setUser(e.target.value); setOrg(''); }} required disabled={fixtures.isPending}>
            <option value="">Choose a user…</option>
            {users.map((u) => (
              <option key={u.key} value={u.key}>
                {u.name} ({u.email})
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-2">
          <Label htmlFor="dev-org" required className="text-base">
            Test organisation
          </Label>
          <NativeSelect id="dev-org" className="h-12 text-base" value={org} onChange={(e) => { setOrg(e.target.value); }} required disabled={!user}>
            <option value="">Choose an organisation…</option>
            {memberOrgs.map((o) => (
              <option key={o.platformOrgId} value={o.platformOrgId}>
                {o.name} ({o.platformOrgId})
              </option>
            ))}
          </NativeSelect>
        </div>
        {login.error && <InlineAlert tone="danger">{errorMessage(login.error)}</InlineAlert>}
        <Button type="submit" size="lg" className="h-12 w-full text-base" loading={login.isPending} disabled={!user || !org}>
          <SignInIcon className="size-5" aria-hidden="true" />
          Sign in
        </Button>
      </form>
      <InlineAlert tone="warning" title="Development mode only" className="mt-6">
        The backend runs with fixture users (AUTH_MODE=dev). Production sign-in always goes through Correm Suite.
      </InlineAlert>
    </AuthLayout>
  );
}
