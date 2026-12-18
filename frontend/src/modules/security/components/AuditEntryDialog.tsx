import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, unwrap } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { describeAction, describeEntity } from '@/components/common/audit-trail';
import { DescriptionList } from '@/components/data-display/description-list';
import { ErrorState } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { Button } from '@/components/ui/button';
import { DialogContent } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { CopyIcon } from '@/constants/icons';
import { formatDateTime } from '@/utils/dates';
import { auditValueText, recordPath } from '../audit-meta';

function Value({ v }: { v: unknown }) {
  const text = auditValueText(v);
  const muted = v === null || v === undefined || v === '';
  return <pre className={`font-sans text-sm break-words whitespace-pre-wrap ${muted ? 'text-muted-foreground italic' : 'text-foreground'}`}>{text}</pre>;
}

/** One audit entry (GET /audit-logs/{id}): actor, origin and the before → after of each changed field, all as plain text. */
export function AuditEntryDialog({ id, onFilterRecord }: { id: string; onFilterRecord: (entityType: string, entityId: string) => void }) {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['audit-logs', id], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/audit-logs/{id}', { params: { path: { id } }, signal })) });
  const e = q.data;
  const changes = e?.changes ? Object.entries(e.changes) : [];
  const metadata = e?.metadata ? Object.entries(e.metadata) : [];
  const path = e ? recordPath(e.entityType, e.entityId, can) : undefined;

  const copy = (text: string) => {
    navigator.clipboard.writeText(text).then(() => notify.success('Copied'), () => notify.info('Copy is not available in this browser'));
  };

  return (
    <DialogContent title={e ? describeAction(e.action) : 'Audit entry'} description={e ? formatDateTime(e.occurredAt) : undefined} size="lg">
      {q.isPending && <Skeleton className="h-48 w-full" />}
      {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
      {e && (
        <div className="space-y-6">
          <DescriptionList
            items={[
              { label: 'Who', value: e.actorName ? `${e.actorName} (${e.actorType})` : e.actorType },
              { label: 'User ID', value: e.actorUserId ? <span className="font-mono text-xs">{e.actorUserId}</span> : null },
              { label: 'Action', value: <span className="font-mono text-xs">{e.action}</span> },
              {
                label: 'Record',
                value: (
                  <span>
                    {describeEntity(e.entityType) || e.entityType}
                    {e.entityId && <span className="ml-1 font-mono text-xs text-muted-foreground">{e.entityId}</span>}
                    {path && (
                      <>
                        {' '}
                        · <Link to={path} className="text-accent hover:underline">Open</Link>
                      </>
                    )}
                    {e.entityId && (
                      <>
                        {' '}
                        · <button type="button" className="text-accent hover:underline" onClick={() => { onFilterRecord(e.entityType, e.entityId ?? ''); }}>All changes to this record</button>
                      </>
                    )}
                  </span>
                ),
              },
              { label: 'IP address', value: e.ip ? <span className="font-mono text-xs">{e.ip}</span> : null },
              {
                label: 'Request ID',
                value: e.requestId ? (
                  <span className="inline-flex items-center gap-2">
                    <span className="font-mono text-xs break-all">{e.requestId}</span>
                    <Button variant="ghost" size="icon-sm" aria-label="Copy request ID" onClick={() => { copy(e.requestId ?? ''); }}>
                      <CopyIcon aria-hidden="true" />
                    </Button>
                  </span>
                ) : null,
              },
            ]}
          />

          <section aria-labelledby="audit-changes">
            <h3 id="audit-changes" className="mb-2 text-sm font-semibold text-foreground">Changes</h3>
            {changes.length === 0 ? (
              <p className="text-sm text-muted-foreground">No field changes were recorded for this action.</p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-border">
                <table className="w-full border-collapse text-sm">
                  <caption className="sr-only">Fields changed, before and after</caption>
                  <thead className="bg-surface-muted">
                    <tr className="border-b border-border">
                      <th scope="col" className="h-9 px-3 text-left text-xs font-semibold text-muted-foreground uppercase">Field</th>
                      <th scope="col" className="h-9 px-3 text-left text-xs font-semibold text-muted-foreground uppercase">Before</th>
                      <th scope="col" className="h-9 px-3 text-left text-xs font-semibold text-muted-foreground uppercase">After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {changes.map(([field, c]) => (
                      <tr key={field} className="border-b border-border align-top last:border-b-0">
                        <th scope="row" className="px-3 py-2 text-left font-mono text-xs font-medium text-foreground">{field}</th>
                        <td className="max-w-64 px-3 py-2"><Value v={c.from} /></td>
                        <td className="max-w-64 px-3 py-2"><Value v={c.to} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {metadata.length > 0 && (
            <section aria-labelledby="audit-metadata">
              <h3 id="audit-metadata" className="mb-2 text-sm font-semibold text-foreground">Details</h3>
              <dl className="divide-y divide-border rounded-md border border-border">
                {metadata.map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[10rem_minmax(0,1fr)] gap-3 px-3 py-2">
                    <dt className="font-mono text-xs text-muted-foreground">{k}</dt>
                    <dd><Value v={v} /></dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
      )}
    </DialogContent>
  );
}
