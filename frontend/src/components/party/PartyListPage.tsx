import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DataTable, TableFilter, TableSearch } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AddIcon, CustomersIcon, DownloadIcon, MoreIcon, UploadIcon, VendorsIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { PartyImportDialog } from './PartyImportDialog';
import { GST_TREATMENTS, gstTreatmentLabel, type PartyConfig, type PartyListQuery, type PartySummary } from './types';

const col = createColumnHelper<PartySummary>();

/** All customers or all vendors: server-side search, filters, sort and paging; state kept in the URL. */
export function PartyListPage({ config }: { config: PartyConfig }) {
  const { can } = useSession();
  const lp = useListParams(['status', 'gstTreatment'], { sort: 'displayName' });
  const [importing, setImporting] = useState(false);
  const status = (lp.filters.status ?? 'active') as 'active' | 'inactive' | 'all';
  const query: PartyListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(lp.search ? { search: lp.search } : {}),
    sort: lp.sort as PartyListQuery['sort'],
    ...(status !== 'all' ? { status } : {}),
    ...(lp.filters.gstTreatment ? { gstTreatment: lp.filters.gstTreatment as PartyListQuery['gstTreatment'] } : {}),
  };
  const list = useQuery({
    queryKey: [config.resource, 'list', query],
    queryFn: ({ signal }) => config.api.list(query, signal),
    placeholderData: keepPreviousData,
  });

  const columns = useMemo(
    () => [
      col.accessor('displayName', {
        header: 'Name',
        meta: { sortKey: 'displayName', hideable: false },
        cell: (c) => (
          <div className="min-w-0">
            <Link to={`${config.basePath}/${c.row.original.id}`} className="font-medium text-accent hover:underline">
              {c.getValue()}
            </Link>
            {c.row.original.companyName && c.row.original.companyName !== c.getValue() && <p className="truncate text-xs text-muted-foreground">{c.row.original.companyName}</p>}
          </div>
        ),
      }),
      col.accessor('email', { header: 'Email', cell: (c) => c.getValue() ?? <span className="text-muted-foreground">—</span> }),
      col.accessor('phone', { header: 'Phone', cell: (c) => c.getValue() ?? <span className="text-muted-foreground">—</span> }),
      col.accessor('gstTreatment', { header: 'GST treatment', cell: (c) => gstTreatmentLabel(c.getValue()) }),
      col.accessor('gstin', { header: 'GSTIN', cell: (c) => (c.getValue() ? <span className="font-mono text-xs">{c.getValue()}</span> : <span className="text-muted-foreground">—</span>) }),
      col.accessor('balance', { header: config.balanceLabel, meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
    ],
    [config],
  );

  const Icon = config.kind === 'customer' ? CustomersIcon : VendorsIcon;
  const filtered = lp.activeFilterCount > 0 || status !== 'active';
  return (
    <PageContainer>
      <PageHeader
        title={config.plural}
        description={config.kind === 'customer' ? 'People and businesses you sell to.' : 'Suppliers you buy from.'}
        actions={
          <>
            {can(config.resource, 'create') && (
              <Button asChild icon={<AddIcon />}>
                <Link to={`${config.basePath}/new`}>New {config.singular.toLowerCase()}</Link>
              </Button>
            )}
            {(can(config.resource, 'create') || can(config.resource, 'export')) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label={`More ${config.plural.toLowerCase()} actions`}>
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {can(config.resource, 'create') && (
                    <DropdownMenuItem onSelect={() => { setImporting(true); }}>
                      <UploadIcon aria-hidden="true" /> Import from CSV
                    </DropdownMenuItem>
                  )}
                  {can(config.resource, 'export') && (
                    <DropdownMenuItem asChild>
                      <a href={config.api.exportUrl} download>
                        <DownloadIcon aria-hidden="true" /> Export all as CSV
                      </a>
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />
      <DataTable
        id={config.resource}
        caption={`${config.plural} list`}
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        sort={lp.sort}
        onSortChange={(sort) => { lp.update({ sort }); }}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        toolbar={
          <>
            <TableSearch label={`Search ${config.plural.toLowerCase()}`} placeholder="Name, company, email, phone or GSTIN" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter
              label="Status"
              value={status}
              onChange={(v) => { lp.update({ status: v === 'active' ? undefined : v }); }}
              includeAll={false}
              options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All statuses' }]}
            />
            <TableFilter label="GST treatment" value={lp.filters.gstTreatment} onChange={(v) => { lp.update({ gstTreatment: v }); }} options={GST_TREATMENTS} />
            {filtered && (
              <Button variant="ghost" size="sm" onClick={lp.reset}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title={`No ${config.plural.toLowerCase()} match`} description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={<Icon />}
              title={`No ${config.plural.toLowerCase()} yet`}
              description={config.kind === 'customer' ? 'Add the people and businesses you invoice.' : 'Add the suppliers whose bills you record.'}
              action={
                can(config.resource, 'create') && (
                  <Button asChild icon={<AddIcon />}>
                    <Link to={`${config.basePath}/new`}>New {config.singular.toLowerCase()}</Link>
                  </Button>
                )
              }
            />
          )
        }
      />
      <PartyImportDialog config={config} open={importing} onOpenChange={setImporting} />
    </PageContainer>
  );
}
