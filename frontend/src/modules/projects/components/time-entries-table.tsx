import { useMutation, useQueryClient } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { DataTable, type DataTableProps } from '@/components/data-display/data-table';
import { notify } from '@/components/feedback/toast';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DeleteIcon, EditIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { invoicePath, projectKeys, timeApi, timeKeys, type TimeEntry, type TimeEntryPageMeta } from '../api';
import { decimalHours, formatMinutes } from '../lib/duration';
import { LogTimeDialog } from './log-time-dialog';

const col = createColumnHelper<TimeEntry>();
const dash = <span className="text-muted-foreground">—</span>;

/** Billed (with its invoice), unbilled or non-billable: words and colour together. */
export function BillingState({ entry }: { entry: TimeEntry }) {
  const { can } = useSession();
  if (entry.billed && entry.invoice) {
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        <Badge tone="success">Billed</Badge>
        {can('sales', 'view') ? (
          <Link to={invoicePath(entry.invoice.id)} className="text-accent hover:underline">
            {entry.invoice.invoiceNumber}
          </Link>
        ) : (
          <span className="text-muted-foreground">{entry.invoice.invoiceNumber}</span>
        )}
      </span>
    );
  }
  if (!entry.billable) return <Badge tone="neutral">Non-billable</Badge>;
  return <Badge tone="warning">Unbilled</Badge>;
}

/** Totals of every entry matching the filters (from the server's meta), in hours. */
export function TimeTotals({ meta }: { meta: TimeEntryPageMeta | undefined }) {
  if (!meta) return null;
  const items: { label: string; minutes: number }[] = [
    { label: 'Total', minutes: meta.totalMinutes },
    { label: 'Billable', minutes: meta.billableMinutes },
    { label: 'Billed', minutes: meta.billedMinutes },
    { label: 'Unbilled', minutes: meta.unbilledMinutes },
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Time totals of the filtered entries">
      {items.map((i) => (
        <div key={i.label} className="rounded-lg border border-border bg-surface px-4 py-3">
          <dt className="text-xs font-medium text-muted-foreground">{i.label} hours</dt>
          <dd className="mt-0.5 text-lg font-semibold text-foreground tabular-nums">
            {formatMinutes(i.minutes)} <span className="text-xs font-normal text-muted-foreground">({decimalHours(i.minutes)} h)</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Time entries with edit / delete of unbilled ones (Zoho's timesheet list). */
export function TimeEntriesTable({
  id,
  caption,
  page,
  isLoading,
  error,
  onRetry,
  onPageChange,
  onPageSizeChange,
  toolbar,
  empty,
  hideProject = false,
}: {
  id: string;
  caption: string;
  page: { items: TimeEntry[]; meta: TimeEntryPageMeta } | undefined;
  isLoading: boolean;
  error: unknown;
  onRetry: () => void;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  toolbar?: ReactNode;
  empty: ReactNode;
  hideProject?: boolean;
}) {
  const { can } = useSession();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<TimeEntry | null>(null);
  const [deleting, setDeleting] = useState<TimeEntry | null>(null);
  const mayEdit = can('projects', 'edit');
  const mayDelete = can('projects', 'delete');

  const remove = useMutation({
    mutationFn: (e: TimeEntry) => timeApi.remove(e.id),
    onSuccess: () => {
      notify.success('Time entry deleted');
      void qc.invalidateQueries({ queryKey: timeKeys.all });
      void qc.invalidateQueries({ queryKey: projectKeys.all });
      setDeleting(null);
    },
    onError: (err) => {
      notify.error(err, 'Could not delete the time entry');
      if (asApiError(err).status === 409 || asApiError(err).status === 404) void qc.invalidateQueries({ queryKey: timeKeys.all });
      setDeleting(null);
    },
  });

  const columns = useMemo(() => {
    const date = col.accessor('workDate', { header: 'Date', meta: { hideable: false }, cell: (c) => <span className="whitespace-nowrap">{formatDate(c.getValue())}</span> });
    const project = col.accessor((r) => r.project.projectName, {
      id: 'project',
      header: 'Project',
      cell: (c) => (
        <Link to={`/projects/${c.row.original.project.id}`} className="font-medium text-accent hover:underline">
          {c.getValue()}
        </Link>
      ),
    });
    const task = col.accessor((r) => r.task.name, { id: 'task', header: 'Task' });
    const staff = col.accessor((r) => r.employee.name, { id: 'staff', header: 'Staff' });
    const notes = col.accessor('notes', { header: 'Notes', cell: (c) => { const v = c.getValue(); return v ? <span className="line-clamp-2 max-w-xs">{v}</span> : dash; } });
    const billing = col.display({ id: 'billing', header: 'Billing', cell: (c) => <BillingState entry={c.row.original} /> });
    const time = col.accessor('minutes', {
      header: 'Time',
      meta: { numeric: true, hideable: false },
      cell: (c) => {
        const m = c.getValue();
        return <span className="font-medium tabular-nums" title={`${decimalHours(m)} hours`}>{formatMinutes(m)}</span>;
      },
    });
    const actions = col.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      meta: { hideable: false },
      cell: (c) => {
        const e = c.row.original;
        if (e.billed) return <span className="text-xs text-muted-foreground">Locked by invoice</span>;
        const what = `${formatMinutes(e.minutes)} on ${formatDate(e.workDate)} by ${e.employee.name}`;
        return (
          <span className="flex justify-end gap-1">
            {mayEdit && (
              <Button variant="ghost" size="icon" aria-label={`Edit time entry: ${what}`} onClick={() => { setEditing(e); }}>
                <EditIcon aria-hidden="true" />
              </Button>
            )}
            {mayDelete && (
              <Button variant="ghost" size="icon" aria-label={`Delete time entry: ${what}`} onClick={() => { setDeleting(e); }}>
                <DeleteIcon aria-hidden="true" />
              </Button>
            )}
          </span>
        );
      },
    });
    const cols: DataTableProps<TimeEntry>['columns'] = [date, ...(hideProject ? [] : [project]), task, staff, notes, billing, time, ...(mayEdit || mayDelete ? [actions] : [])];
    return cols;
  }, [hideProject, mayEdit, mayDelete]);

  return (
    <>
      <DataTable
        id={id}
        caption={caption}
        columns={columns}
        data={page?.items}
        meta={page?.meta}
        isLoading={isLoading}
        error={error}
        onRetry={onRetry}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
        rowKey={(r) => r.id}
        toolbar={toolbar}
        empty={empty}
      />
      <LogTimeDialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} entry={editing ?? undefined} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => { if (!o) setDeleting(null); }}
        title="Delete this time entry?"
        description={deleting ? `${formatMinutes(deleting.minutes)} on ${deleting.project.projectName} · ${deleting.task.name}, ${formatDate(deleting.workDate)}, by ${deleting.employee.name}. This cannot be undone.` : ''}
        confirmLabel="Delete"
        pending={remove.isPending}
        onConfirm={() => { if (deleting) remove.mutate(deleting); }}
      />
    </>
  );
}
