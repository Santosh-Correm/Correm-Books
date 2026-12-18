import { useQuery } from '@tanstack/react-query';
import { api, unwrapPage } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { HistoryIcon } from '@/constants/icons';
import { formatDateTime } from '@/utils/dates';

const SPECIAL: Record<string, string> = {
  'session.created': 'Signed in',
  'session.revoked': 'Signed out or session ended',
  'settings.updated': 'Changed settings',
};

/** "invoice.approved" → "Approved"; a few actions read better in their own words. */
export function describeAction(action: string): string {
  const special = SPECIAL[action];
  if (special) return special;
  const [, verb = action] = action.split('.');
  return verb.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

/** The record type of an audit entry in words ("sales_order" → "sales order"); empty for sign-ins. */
export function describeEntity(entityType: string): string {
  return entityType === 'session' ? '' : entityType.replace(/_/g, ' ');
}

/** Who did what and when to one record, from the backend's audit log (needs audit:view). */
export function AuditTrail({ entityType, entityId }: { entityType: string; entityId: string }) {
  const { can } = useSession();
  const allowed = can('audit', 'view');
  const q = useQuery({
    queryKey: ['audit-logs', entityType, entityId],
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/audit-logs', { params: { query: { entityType, entityId, pageSize: 50 } }, signal })),
    enabled: allowed,
  });
  return (
    <Card>
      <CardHeader title="History" description="Every change is recorded and cannot be edited." />
      <CardBody>
        {!allowed && <p className="text-sm text-muted-foreground">Your role cannot view the audit history.</p>}
        {allowed && q.isPending && <Skeleton className="h-16 w-full" />}
        {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
        {q.data?.items.length === 0 && <EmptyState icon={<HistoryIcon />} title="No history yet" className="py-6" />}
        {q.data && q.data.items.length > 0 && (
          <ol className="relative space-y-4 border-l border-border pl-5">
            {q.data.items.map((e) => (
              <li key={e.id} className="relative">
                <span className="absolute top-1.5 -left-[25px] size-2.5 rounded-full border-2 border-surface bg-accent" aria-hidden="true" />
                <p className="text-sm font-medium text-foreground">{describeAction(e.action)}</p>
                <p className="text-xs text-muted-foreground">
                  {e.actorName ?? e.actorType} · <time dateTime={e.occurredAt}>{formatDateTime(e.occurredAt)}</time>
                </p>
              </li>
            ))}
          </ol>
        )}
      </CardBody>
    </Card>
  );
}
