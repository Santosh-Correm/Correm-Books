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
import { AddIcon, ItemsIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { ADJUSTMENT_STATUSES, adjustmentApi, stockKeys, type AdjustmentListQuery, type AdjustmentSummary } from '../stock-api';

const col = createColumnHelper<AdjustmentSummary>();
const dash = <span className="text-muted-foreground">—</span>;
const MODES = [{ value: 'quantity', label: 'Quantity' }, { value: 'value', label: 'Value' }] as const;

/** Status pill of an adjustment ("adjusted" is posted to the ledger). */
function AdjustmentStatus({ status }: { status: AdjustmentSummary['status'] }) {
  return <StatusBadge status={status === 'adjusted' ? 'posted' : status} label={ADJUSTMENT_STATUSES.find((s) => s.value === status)?.label ?? status} />;
}

/** Inventory adjustments (Zoho's list): status, mode, warehouse and date filters, all kept in the URL. */
export default function AdjustmentListPage() {
  const { can } = useSession();
  const lp = useListParams(['status', 'mode', 'warehouseId', 'from', 'to']);
  const f = lp.filters;
  const warehouses = useAllWarehouses();
  const query: AdjustmentListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(lp.search ? { search: lp.search } : {}),
    ...(f.status === 'draft' || f.status === 'adjusted' || f.status === 'void' ? { status: f.status } : {}),
    ...(f.mode === 'quantity' || f.mode === 'value' ? { mode: f.mode } : {}),
    ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}),
    ...(f.from ? { from: f.from } : {}),
    ...(f.to ? { to: f.to } : {}),
  };
  const list = useQuery({ queryKey: stockKeys.adjustmentList(query), queryFn: ({ signal }) => adjustmentApi.list(query, signal), placeholderData: keepPreviousData });

  const columns = useMemo(
    () => [
      col.accessor('adjustmentDate', { header: 'Date', cell: (c) => formatDate(c.getValue()) }),
      col.accessor('adjustmentNumber', {
        header: 'Adjustment',
        meta: { hideable: false },
        cell: (c) => (
          <Link to={`/inventory/adjustments/${c.row.original.id}`} className="font-medium text-accent hover:underline">
            {c.getValue()}
          </Link>
        ),
      }),
      col.accessor('reason', { header: 'Reason', cell: (c) => <span className="line-clamp-2">{c.getValue()}</span> }),
      col.accessor((r) => r.warehouse.name, { id: 'warehouse', header: 'Warehouse' }),
      col.accessor('mode', { header: 'Type', cell: (c) => (c.getValue() === 'value' ? 'Value' : 'Quantity') }),
      col.accessor('status', { header: 'Status', cell: (c) => <AdjustmentStatus status={c.getValue()} /> }),
      col.accessor('reference', { header: 'Reference', cell: (c) => c.getValue() ?? dash }),
      col.accessor('lineCount', { header: 'Items', meta: { numeric: true }, cell: (c) => c.getValue() }),
    ],
    [],
  );

  const filtered = lp.activeFilterCount > 0;
  const newButton = can('items', 'create') && (
    <Button asChild icon={<AddIcon />}>
      <Link to="/inventory/adjustments/new">New adjustment</Link>
    </Button>
  );
  return (
    <PageContainer>
      <PageHeader
        title="Inventory adjustments"
        description="Corrections of the quantity or value of stock on hand (stock counts, damage, write-downs). Adjusting posts the change to Inventory Asset at first-in first-out cost."
        breadcrumbs={[{ label: 'Inventory', to: '/inventory/stock' }, { label: 'Inventory adjustments' }]}
        actions={newButton}
      />
      <DataTable
        id="inventory-adjustments"
        caption="Inventory adjustments"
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
            <TableSearch label="Search adjustments" placeholder="Number, reason or reference" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter label="Status" value={f.status} onChange={(v) => { lp.update({ status: v }); }} options={ADJUSTMENT_STATUSES} />
            <TableFilter label="Type" value={f.mode} onChange={(v) => { lp.update({ mode: v }); }} options={MODES} />
            {(warehouses.data?.length ?? 0) > 1 && (
              <TableFilter
                label="Warehouse"
                value={f.warehouseId}
                onChange={(v) => { lp.update({ warehouseId: v }); }}
                options={(warehouses.data ?? []).map((w) => ({ value: w.id, label: warehouseLabel(w) }))}
              />
            )}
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
            <EmptyState title="No adjustments match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={<ItemsIcon />}
              title="No inventory adjustments yet"
              description="Record a stock count difference, damaged or lost goods, or a change in the value of stock on hand. Only items that track inventory can be adjusted."
              action={newButton}
            />
          )
        }
      />
    </PageContainer>
  );
}
