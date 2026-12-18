import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { api, unwrap } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { DataTable, DateRangeFilter, TableFilter, TableSearch } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { DocumentStatus } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { CustomerSelect, VendorSelect } from '@/components/forms/entity-selects';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { AddIcon, DocumentIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import type { DocConfig, DocListQuery, DocSummary } from './types';

const col = createColumnHelper<DocSummary>();

/** All documents of one kind (Zoho's list view): search, status, party, period, overdue; state in the URL. */
export function DocListPage({ config }: { config: DocConfig }) {
  const { can } = useSession();
  const partyParam = config.side === 'sale' ? 'customerId' : 'vendorId';
  const docTypeField = config.fields.docType;
  const lp = useListParams(['status', partyParam, 'from', 'to', 'overdue', ...(docTypeField ? ['docType'] : [])], { sort: config.sortable ? `-${config.sortable.date}` : undefined });
  const query: DocListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(lp.search ? { search: lp.search } : {}),
    ...(lp.sort && config.sortable ? { sort: lp.sort } : {}),
    ...(lp.filters.status ? { status: lp.filters.status } : {}),
    ...(lp.filters[partyParam] ? { partyId: lp.filters[partyParam] } : {}),
    ...(lp.filters.from ? { from: lp.filters.from } : {}),
    ...(lp.filters.to ? { to: lp.filters.to } : {}),
    ...(lp.filters.overdue === 'true' && config.overdueFilter ? { overdue: true } : {}),
    ...(docTypeField && lp.filters.docType ? { docType: lp.filters.docType } : {}),
  };
  const list = useQuery({ queryKey: [config.kind, 'list', query], queryFn: ({ signal }) => config.api.list(query, signal), placeholderData: keepPreviousData });
  const partyFilter = lp.filters[partyParam];
  const partyName = useQuery({
    queryKey: ['party-name', config.side, partyFilter],
    queryFn: async ({ signal }) =>
      config.side === 'sale'
        ? (await unwrap(api.GET('/api/v1/customers/{id}', { params: { path: { id: partyFilter ?? '' } }, signal }))).displayName
        : (await unwrap(api.GET('/api/v1/vendors/{id}', { params: { path: { id: partyFilter ?? '' } }, signal }))).displayName,
    enabled: !!partyFilter,
    staleTime: 5 * 60_000,
  });

  const columns = useMemo(() => {
    const s = config.sortable;
    const dash = <span className="text-muted-foreground">—</span>;
    return [
      col.accessor('date', { header: 'Date', meta: { sortKey: s?.date, hideable: false }, cell: (c) => formatDate(c.getValue()) }),
      col.accessor('number', {
        header: config.fields.numberLabel,
        meta: { sortKey: s?.number, hideable: false },
        cell: (c) => <Link to={`${config.basePath}/${c.row.original.id}`} className="font-medium text-accent hover:underline">{c.getValue()}</Link>,
      }),
      col.accessor('partyName', {
        header: config.side === 'sale' ? 'Customer' : 'Vendor',
        cell: (c) => <Link to={`${config.side === 'sale' ? '/customers' : '/vendors'}/${c.row.original.partyId}`} className="hover:underline">{c.getValue()}</Link>,
      }),
      ...(config.fields.docType
        ? [col.accessor('docType', { header: config.fields.docType.label, cell: (c) => { const v = c.getValue(); return v ? (config.fields.docType?.options.find((o) => o.value === v)?.label ?? v) : dash; } })]
        : []),
      ...(config.fields.reference && config.listReference ? [col.accessor('reference', { header: config.fields.reference.label, cell: (c) => c.getValue() ?? dash })] : []),
      col.accessor('status', { header: 'Status', cell: (c) => <DocumentStatus status={c.row.original.displayStatus ?? c.getValue()} overdue={c.row.original.overdue} /> }),
      ...(config.secondDateLabel ? [col.accessor('secondDate', { header: config.secondDateLabel, meta: { sortKey: s?.secondDate }, cell: (c) => { const v = c.getValue(); return v ? formatDate(v) : dash; } })] : []),
      col.accessor('total', { header: 'Amount', meta: { numeric: true, sortKey: s?.total }, cell: (c) => <Money value={c.getValue()} /> }),
      ...(config.balanceLabel ? [col.accessor('balance', { header: config.balanceLabel, meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> })] : []),
    ];
  }, [config]);

  const filtered = lp.activeFilterCount > 0;
  const PartySelect = config.side === 'sale' ? CustomerSelect : VendorSelect;
  const partyId = lp.filters[partyParam];
  return (
    <PageContainer>
      <PageHeader
        title={config.plural}
        description={config.description}
        actions={
          can(config.resource, 'create') && (
            <Button asChild icon={<AddIcon />}>
              <Link to={`${config.basePath}/new${partyId ? `?${partyParam}=${partyId}` : ''}`}>New {config.singular.toLowerCase()}</Link>
            </Button>
          )
        }
      />
      <DataTable
        id={config.kind}
        caption={`${config.plural} list`}
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        sort={config.sortable ? lp.sort : undefined}
        onSortChange={config.sortable ? (sort) => { lp.update({ sort }); } : undefined}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        toolbar={
          <>
            <TableSearch label={`Search ${config.plural.toLowerCase()}`} placeholder="Number or reference" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter label="Status" value={lp.filters.status} onChange={(v) => { lp.update({ status: v }); }} options={config.statuses} />
            {docTypeField && <TableFilter label={docTypeField.label} value={lp.filters.docType} onChange={(v) => { lp.update({ docType: v }); }} options={docTypeField.options} />}
            <div className="w-56">
              <PartySelect
                aria-label={config.side === 'sale' ? 'Filter by customer' : 'Filter by vendor'}
                value={partyId ?? null}
                selectedLabel={partyName.data}
                placeholder={config.side === 'sale' ? 'All customers' : 'All vendors'}
                clearable
                className="[&_button]:h-8"
                onChange={(v) => { lp.update({ [partyParam]: v ?? undefined }); }}
              />
            </div>
            <DateRangeFilter from={lp.filters.from} to={lp.filters.to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />
            {config.overdueFilter && (
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={lp.filters.overdue === 'true'} onChange={(e) => { lp.update({ overdue: e.target.checked ? 'true' : undefined }); }} />
                Overdue only
              </label>
            )}
            {filtered && <Button variant="ghost" size="sm" onClick={lp.reset}>Clear filters</Button>}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title={`No ${config.plural.toLowerCase()} match`} description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={<DocumentIcon />}
              title={`No ${config.plural.toLowerCase()} yet`}
              description={config.emptyText}
              action={can(config.resource, 'create') && <Button asChild icon={<AddIcon />}><Link to={`${config.basePath}/new`}>New {config.singular.toLowerCase()}</Link></Button>}
            />
          )
        }
      />
    </PageContainer>
  );
}
