import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { useAllWarehouses, warehouseLabel } from '@/components/common/warehouses';
import { DataTable, DateRangeFilter, TableFilter, TableSearch } from '@/components/data-display/data-table';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { AddIcon, TransferIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { stockKeys, transferApi, TRANSFER_STATUSES, type TransferListQuery, type TransferOrderSummary } from '../stock-api';

const col = createColumnHelper<TransferOrderSummary>();
const dash = <span className="text-muted-foreground">—</span>;
const STATUS_VALUES = new Set<string>(TRANSFER_STATUSES.map((s) => s.value));
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const transferStatusLabel = (status: string) => TRANSFER_STATUSES.find((s) => s.value === status)?.label ?? status;

/** Transfer orders: stock moved between own warehouses (quantities only, nothing posted). Filters live in the URL. */
export default function TransferListPage() {
  const { can } = useSession();
  const lp = useListParams(['status', 'warehouseId', 'from', 'to']);
  const f = lp.filters;
  const warehouses = useAllWarehouses();
  const query: TransferListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(lp.search ? { search: lp.search } : {}),
    ...(f.status && STATUS_VALUES.has(f.status) ? { status: f.status as NonNullable<TransferListQuery['status']> } : {}),
    ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}),
    ...(f.from && DATE.test(f.from) ? { from: f.from } : {}),
    ...(f.to && DATE.test(f.to) ? { to: f.to } : {}),
  };
  const list = useQuery({ queryKey: stockKeys.transferList(query), queryFn: ({ signal }) => transferApi.list(query, signal), placeholderData: keepPreviousData });

  const columns = useMemo(
    () => [
      col.accessor('transferDate', { header: 'Date', cell: (c) => formatDate(c.getValue()) }),
      col.accessor('transferNumber', {
        header: 'Transfer order',
        meta: { hideable: false },
        cell: (c) => (
          <Link to={`/inventory/transfer-orders/${c.row.original.id}`} className="font-medium text-accent hover:underline">
            {c.getValue()}
          </Link>
        ),
      }),
      col.display({
        id: 'route',
        header: 'From → To',
        cell: (c) => (
          <span>
            {c.row.original.fromWarehouse.name}
            <span aria-hidden="true" className="px-1.5 text-muted-foreground">→</span>
            <span className="sr-only"> to </span>
            {c.row.original.toWarehouse.name}
          </span>
        ),
      }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} label={transferStatusLabel(c.getValue())} /> }),
      col.accessor('receivedDate', { header: 'Received', cell: (c) => (c.getValue() ? formatDate(c.getValue()) : dash) }),
      col.accessor('lineCount', { header: 'Items', meta: { numeric: true }, cell: (c) => c.getValue() }),
      col.accessor('reason', { header: 'Reason', cell: (c) => (c.getValue() ? <span className="line-clamp-1">{c.getValue()}</span> : dash) }),
    ],
    [],
  );

  const filtered = lp.activeFilterCount > 0;
  const newButton = can('items', 'create') && (
    <Button asChild icon={<AddIcon />}>
      <Link to="/inventory/transfer-orders/new">New transfer order</Link>
    </Button>
  );
  return (
    <PageContainer>
      <PageHeader
        title="Transfer orders"
        breadcrumbs={[{ label: 'Inventory', to: '/inventory/stock' }, { label: 'Transfer orders' }]}
        description="Move stock between your warehouses. Transfers change quantities per warehouse only: nothing is posted to the ledger, and stock in transit belongs to neither warehouse until it is received."
        actions={newButton}
      />
      <DataTable
        id="transfer-orders"
        caption="Transfer orders list"
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        rowClassName={(r) => (r.status === 'void' ? 'text-muted-foreground' : undefined)}
        toolbar={
          <>
            <TableSearch label="Search transfer orders" placeholder="Number or reason" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter label="Status" value={f.status} onChange={(v) => { lp.update({ status: v }); }} options={TRANSFER_STATUSES} />
            <TableFilter
              label="Warehouse"
              value={f.warehouseId}
              onChange={(v) => { lp.update({ warehouseId: v }); }}
              options={(warehouses.data ?? []).map((w) => ({ value: w.id, label: warehouseLabel(w) }))}
            />
            <DateRangeFilter from={f.from} to={f.to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />
            {filtered && (
              <Button variant="ghost" size="sm" onClick={lp.reset}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No transfer orders match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={<TransferIcon />}
              title="No transfer orders yet"
              description="Create a transfer order to move goods that track inventory from one warehouse to another."
              action={newButton}
            />
          )
        }
      />
    </PageContainer>
  );
}
