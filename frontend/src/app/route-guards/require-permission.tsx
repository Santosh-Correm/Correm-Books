import type { ReactNode } from 'react';
import { useSession } from '@/app/providers/session';
import { AccessDenied } from '@/components/feedback/states';
import { PageContainer } from '@/components/layout/page';
import type { Action, Resource } from '@/utils/permissions';

/** Shows "access denied" instead of the page when the role lacks the permission (deep links included). */
export function RequirePermission({ resource, action = 'view', children }: { resource: Resource; action?: Action; children: ReactNode }) {
  const { can } = useSession();
  if (!can(resource, action)) {
    return (
      <PageContainer>
        <div className="rounded-lg border border-border bg-surface">
          <AccessDenied />
        </div>
      </PageContainer>
    );
  }
  return <>{children}</>;
}
