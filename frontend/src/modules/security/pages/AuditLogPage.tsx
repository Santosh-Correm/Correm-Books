import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, unwrapPage } from '@/api/client';
import type { components } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import { describeAction, describeEntity } from '@/components/common/audit-trail';
import { DataTable } from '@/components/data-display/data-table';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { HistoryIcon, ViewIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDateTime, formatRelative } from '@/utils/dates';
import { ACTION_SUGGESTIONS, ENTITY_TYPE_SUGGESTIONS, recordPath } from '../audit-meta';
import { AuditEntryDialog } from '../components/AuditEntryDialog';

type AuditEntry = components['schemas']['AuditEntry'];
const col = createColumnHelper<AuditEntry>();
const FILTERS = ['entityType', 'entityId', 'action', 'from', 'to'] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Local midnight of a calendar date as an ISO timestamp (the API's from/to are date-times; "to" is exclusive). */
const startOf = (d: string) => new Date(`${d}T00:00:00`).toISOString();
const startOfNextDay = (d: string) => {
  const x = new Date(`${d}T00:00:00`);
  x.setDate(x.getDate() + 1);
  return x.toISOString();
};

function FilterBar({ initial, onApply, onClear, active }: { initial: Record<string, string>; onApply: (v: Record<string, string>) => void; onClear: () => void; active: boolean }) {
  const [v, setV] = useState<Record<string, string>>(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (k: string, val: string) => { setV((p) => ({ ...p, [k]: val })); setProblem(null); };
  return (
    <form
      className="flex w-full flex-wrap items-end gap-2"
      aria-label="Audit log filters"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const from = v.from ?? '';
        const to = v.to ?? '';
        if (from && to && from > to) {
          setProblem('The start date must be on or before the end date.');
          return;
        }
        onApply(v);
      }}
    >
      <Input aria-label="Record type" placeholder="Record type" list="audit-entity-types" className="h-8 w-48" value={v.entityType ?? ''} onChange={(e) => { set('entityType', e.target.value.trim()); }} maxLength={100} />
      <datalist id="audit-entity-types">{ENTITY_TYPE_SUGGESTIONS.map((t) => <option key={t} value={t} />)}</datalist>
      <Input aria-label="Record ID" placeholder="Record ID" className="h-8 w-56 font-mono text-xs" value={v.entityId ?? ''} onChange={(e) => { set('entityId', e.target.value.trim()); }} maxLength={100} />
      <Input aria-label="Action" placeholder="Action, e.g. bill.voided" list="audit-actions" className="h-8 w-56" value={v.action ?? ''} onChange={(e) => { set('action', e.target.value.trim()); }} maxLength={100} />
      <datalist id="audit-actions">{ACTION_SUGGESTIONS.map((a) => <option key={a} value={a} />)}</datalist>
      <div className="flex items-center gap-1.5">
        <Input type="date" aria-label="From date" className="h-8 w-38" value={v.from ?? ''} onChange={(e) => { set('from', e.target.value); }} />
        <span className="text-muted-foreground" aria-hidden="true">–</span>
        <Input type="date" aria-label="To date" className="h-8 w-38" value={v.to ?? ''} onChange={(e) => { set('to', e.target.value); }} />
      </div>
      <Button type="submit" size="sm">Apply</Button>
      {active && <Button variant="ghost" size="sm" onClick={onClear}>Clear filters</Button>}
      {problem && <p role="alert" className="w-full text-sm text-danger">{problem}</p>}
    </form>
  );
}

/** The organisation's audit log (GET /audit-logs, newest first) with filters and an entry dialog. */
export default function AuditLogPage() {
  const { can } = useSession();
  const lp = useListParams(FILTERS, { pageSize: 25 });
  const [sp] = useSearchParams();
  const entry = sp.get('entry');
  const f = lp.filters;
  const query = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(f.entityType ? { entityType: f.entityType } : {}),
    ...(f.entityId ? { entityId: f.entityId } : {}),
    ...(f.action ? { action: f.action } : {}),
    ...(f.from && ISO_DATE.test(f.from) ? { from: startOf(f.from) } : {}),
    ...(f.to && ISO_DATE.test(f.to) ? { to: startOfNextDay(f.to) } : {}),
  };
  const list = useQuery({
    queryKey: ['audit-logs', 'list', query],
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/audit-logs', { params: { query }, signal })),
    placeholderData: keepPreviousData,
  });

  // The dialog is driven by the URL (no Radix trigger), so focus is handed back to the row's Details button by hand.
  const opener = useRef<HTMLElement | null>(null);
  const open = (id: string | undefined) => {
    if (id && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
    lp.update({ entry: id }, false);
  };
  useEffect(() => {
    if (entry) return;
    const el = opener.current;
    opener.current = null;
    if (el?.isConnected) el.focus();
  }, [entry]);

  const columns = useMemo(
    () => [
      col.accessor('occurredAt', {
        header: 'When',
        meta: { hideable: false },
        cell: (c) => (
          <div className="whitespace-nowrap">
            <time dateTime={c.getValue()}>{formatDateTime(c.getValue())}</time>
            <p className="text-xs text-muted-foreground">{formatRelative(c.getValue())}</p>
          </div>
        ),
      }),
      col.display({
        id: 'actor',
        header: 'Who',
        cell: (c) => (
          <span>
            {c.row.original.actorName ?? <span className="capitalize">{c.row.original.actorType}</span>}
            {c.row.original.actorType !== 'user' && <Badge className="ml-2">{c.row.original.actorType}</Badge>}
          </span>
        ),
      }),
      col.accessor('action', {
        header: 'Action',
        cell: (c) => (
          <div>
            <p className="font-medium">{describeAction(c.getValue())}</p>
            <p className="font-mono text-xs text-muted-foreground">{c.getValue()}</p>
          </div>
        ),
      }),
      col.display({
        id: 'record',
        header: 'Record',
        cell: (c) => {
          const e = c.row.original;
          const path = recordPath(e.entityType, e.entityId, can);
          const name = describeEntity(e.entityType) || 'sign-in';
          return (
            <div className="min-w-0">
              <p className="first-letter:uppercase">{path ? <Link to={path} className="text-accent hover:underline">{name}</Link> : name}</p>
              {e.entityId && <p className="max-w-48 truncate font-mono text-xs text-muted-foreground" title={e.entityId}>{e.entityId}</p>}
            </div>
          );
        },
      }),
      col.accessor('ip', { header: 'IP address', cell: (c) => (c.getValue() ? <span className="font-mono text-xs">{c.getValue()}</span> : <span className="text-muted-foreground">—</span>) }),
      col.display({
        id: 'view',
        header: () => <span className="sr-only">Details</span>,
        meta: { hideable: false, label: 'Details' },
        cell: (c) => (
          <Button variant="ghost" size="sm" icon={<ViewIcon />} onClick={() => { open(c.row.original.id); }} aria-label={`Details of ${describeAction(c.row.original.action)} on ${formatDateTime(c.row.original.occurredAt)}`}>
            Details
          </Button>
        ),
      }),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `open` only writes the URL
    [can],
  );

  const filtered = Object.keys(f).length > 0;
  const filterKey = FILTERS.map((k) => f[k] ?? '').join('|');
  return (
    <PageContainer>
      <PageHeader
        title="Audit log"
        description="Every change to your organisation's records, newest first. Entries cannot be edited or deleted."
        breadcrumbs={[{ label: 'Security & Users', to: '/security' }, { label: 'Audit log' }]}
      />
      <DataTable
        id="audit-log"
        caption="Audit log entries"
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        toolbar={<FilterBar key={filterKey} initial={f} active={filtered} onApply={(v) => { lp.update({ entityType: v.entityType, entityId: v.entityId, action: v.action, from: v.from, to: v.to, entry: undefined }); }} onClear={lp.reset} />}
        empty={
          filtered ? (
            <EmptyState title="No entries match" description="Record types and actions must match exactly, e.g. “invoice” and “invoice.approved”." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={<HistoryIcon />} title="No audit entries yet" />
          )
        }
      />
      <Dialog open={!!entry} onOpenChange={(o) => { if (!o) open(undefined); }}>
        {entry && (
          <AuditEntryDialog
            key={entry}
            id={entry}
            onFilterRecord={(entityType, entityId) => { lp.update({ entityType, entityId, action: undefined, from: undefined, to: undefined, entry: undefined }); }}
          />
        )}
      </Dialog>
    </PageContainer>
  );
}
