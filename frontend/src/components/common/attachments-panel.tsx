import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { api, unwrap, unwrapEmpty, uploadBinary } from '@/api/client';
import type { components, paths } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { AttachmentIcon, DeleteIcon, DownloadIcon, UploadIcon } from '@/constants/icons';
import { formatDateTime } from '@/utils/dates';
import type { Resource } from '@/utils/permissions';

export type Attachment = components['schemas']['Attachment'];
export type AttachmentEntity = NonNullable<paths['/api/v1/attachments']['get']['parameters']['query']>['entityType'];

const MAX_FILES = 10;
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.xlsx,.docx,.csv,.txt,application/pdf,image/png,image/jpeg,image/webp,text/csv,text/plain';

function size(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${String(Math.round(bytes / 1024))} KB`;
  return `${String(Math.round((bytes / (1024 * 1024)) * 10) / 10)} MB`;
}

/**
 * Files attached to a record (Module 16). The backend checks the file type from
 * its bytes, stores it under a random name in the organisation's folder and
 * serves it only to signed-in members allowed to see the record.
 */
export function AttachmentsPanel({ entityType, entityId, resource }: { entityType: AttachmentEntity; entityId: string; resource: Resource }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const key = ['attachments', entityType, entityId];
  const input = useRef<HTMLInputElement>(null);
  const [removing, setRemoving] = useState<Attachment | null>(null);
  const canUpload = can('documents', 'edit') && can(resource, 'edit');
  const canRemove = can('documents', 'delete') && can(resource, 'delete');

  const list = useQuery({ queryKey: key, queryFn: ({ signal }) => unwrap(api.GET('/api/v1/attachments', { params: { query: { entityType, entityId } }, signal })) });
  const upload = useMutation({
    mutationFn: (file: File) =>
      uploadBinary<Attachment>(`/api/v1/attachments?entityType=${entityType}&entityId=${encodeURIComponent(entityId)}&fileName=${encodeURIComponent(file.name)}`, file),
    onSuccess: (a) => { notify.success('File attached', a.fileName); void qc.invalidateQueries({ queryKey: key }); },
    onError: (err) => { notify.error(err, 'Could not attach the file'); },
    onSettled: () => { if (input.current) input.current.value = ''; },
  });
  const remove = useMutation({
    mutationFn: (id: string) => unwrapEmpty(api.DELETE('/api/v1/attachments/{id}', { params: { path: { id } } })),
    onSuccess: () => { notify.success('File removed'); setRemoving(null); void qc.invalidateQueries({ queryKey: key }); },
    onError: (err) => { notify.error(err, 'Could not remove the file'); },
  });

  const count = list.data?.length ?? 0;
  return (
    <Card aria-labelledby={`att-${entityId}`}>
      <CardHeader
        titleId={`att-${entityId}`}
        title="Attachments"
        description={`PDF, images, Excel, Word, CSV or text. Up to ${String(MAX_FILES)} files.`}
        action={
          canUpload && (
            <>
              <input
                ref={input}
                type="file"
                accept={ACCEPT}
                className="sr-only"
                id={`file-${entityId}`}
                aria-label="Choose a file to attach"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) upload.mutate(f);
                }}
              />
              <Button variant="secondary" size="sm" icon={<UploadIcon />} loading={upload.isPending} disabled={count >= MAX_FILES} onClick={() => input.current?.click()}>
                Attach file
              </Button>
            </>
          )
        }
      />
      <CardBody>
        {list.isPending && <Skeleton className="h-10 w-full" />}
        {list.error && <ErrorState error={list.error} onRetry={() => void list.refetch()} />}
        {list.data?.length === 0 && <EmptyState icon={<AttachmentIcon />} title="No files attached" className="py-6" />}
        {list.data && list.data.length > 0 && (
          <ul className="divide-y divide-border rounded-md border border-border">
            {list.data.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <AttachmentIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{a.fileName}</p>
                  <p className="text-xs text-muted-foreground">
                    {size(a.sizeBytes)} · {formatDateTime(a.createdAt)}
                  </p>
                </div>
                <Button variant="ghost" size="sm" asChild>
                  <a href={`/api/v1/attachments/${a.id}/download`} download={a.fileName}>
                    <DownloadIcon aria-hidden="true" /> Download<span className="sr-only"> {a.fileName}</span>
                  </a>
                </Button>
                {canRemove && (
                  <Button variant="ghost" size="icon-sm" aria-label={`Remove ${a.fileName}`} onClick={() => { setRemoving(a); }}>
                    <DeleteIcon aria-hidden="true" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardBody>
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => { if (!o) setRemoving(null); }}
        title="Remove this file?"
        description={<>“{removing?.fileName}” will be deleted. This cannot be undone.</>}
        confirmLabel="Remove file"
        pending={remove.isPending}
        onConfirm={() => { if (removing) remove.mutate(removing.id); }}
      />
    </Card>
  );
}
