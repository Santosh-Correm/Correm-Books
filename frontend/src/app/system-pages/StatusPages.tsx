import { Link, useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { EmptyState } from '@/components/feedback/states';
import { NoResultsIcon, SignInIcon } from '@/constants/icons';
import { AuthLayout } from '@/layouts/AuthLayout';

const REASONS: Record<string, string> = {
  sso_failed: 'The sign-in from Correm Suite could not be verified. Start again from Correm Suite.',
  no_access: 'Your organisation does not have access to CORREM BOOKS.',
  state_mismatch: 'The sign-in link expired or was opened in another browser. Start again from Correm Suite.',
  rate_limited: 'There were too many sign-in attempts from your network in the last minute. Wait a minute, then try again.',
};

export function AuthErrorPage() {
  const [params] = useSearchParams();
  const reason = params.get('reason') ?? 'sso_failed';
  return (
    <AuthLayout title="Sign-in did not complete">
      <p className="text-base">{REASONS[reason] ?? REASONS.sso_failed}</p>
      <Button size="lg" className="mt-6 h-12 w-full text-base" onClick={() => { window.location.assign('/api/auth/sso/start?returnTo=%2Fdashboard'); }}>
        <SignInIcon className="size-5" aria-hidden="true" />
        Try signing in again
      </Button>
    </AuthLayout>
  );
}

export function NoAccessPage() {
  return (
    <AuthLayout title="No access to CORREM BOOKS">
      <p className="text-base">Your organisation does not have a CORREM BOOKS seat or subscription. An administrator can add it in Correm Suite.</p>
    </AuthLayout>
  );
}

export function OrganisationDeletedPage() {
  return (
    <AuthLayout title="This organisation was deleted">
      <p className="text-base">The organisation's CORREM BOOKS data has been deleted. If you belong to another organisation, open it from Correm Suite.</p>
    </AuthLayout>
  );
}

export function NotFoundPage() {
  return (
    <PageContainer>
      <PageHeader title="Page not found" />
      <div className="rounded-lg border border-border bg-surface">
        <EmptyState
          icon={<NoResultsIcon />}
          title="There is nothing at this address"
          description="The link may be mistyped, or the page has moved."
          action={
            <Button asChild variant="secondary">
              <Link to="/dashboard">Go to the dashboard</Link>
            </Button>
          }
        />
      </div>
    </PageContainer>
  );
}
