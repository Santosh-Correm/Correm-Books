import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DataTable, TableFilter, TableSearch } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { AddIcon, ItemsIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { formatQuantity } from '@/utils/money';
import { codeLabel, ITEM_TYPES, itemApi, itemKeys, itemTypeLabel, useAllTaxRates, type Item, type ItemListQuery } from '../api';

const col = createColumnHelper<Item>();
const dash = <span className="text-muted-foreground">—</span>;
const YES_NO = [{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }] as const;

/** Items (goods and services): server-side search, filters, sort and paging, all kept in the URL. */
export default function ItemListPage() {
  const { can } = useSession();
  const lp = useListParams(['status', 'itemType', 'sellable', 'purchasable'], { sort: 'name' });
  const status = (lp.filters.status ?? 'active') as 'active' | 'inactive' | 'all';
  const f = lp.filters;
  const query: ItemListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    sort: lp.sort as ItemListQuery['sort'],
    ...(lp.search ? { search: lp.search } : {}),
    ...(status !== 'all' ? { status } : {}),
    ...(f.itemType === 'goods' || f.itemType === 'service' ? { itemType: f.itemType } : {}),
    ...(f.sellable === 'true' || f.sellable === 'false' ? { sellable: f.sellable } : {}),
    ...(f.purchasable === 'true' || f.purchasable === 'false' ? { purchasable: f.purchasable } : {}),
  };
  const list = useQuery({ queryKey: itemKeys.list(query), queryFn: ({ signal }) => itemApi.list(query, signal), placeholderData: keepPreviousData });
  const rates = useAllTaxRates();
  const canSeeRates = can('gst', 'view');

  const columns = useMemo(
    () => [
      col.accessor('name', {
        header: 'Name',
        meta: { sortKey: 'name', hideable: false },
        cell: (c) => (
          <div className="min-w-0">
            <Link to={`/inventory/items/${c.row.original.id}`} className="font-medium text-accent hover:underline">
              {c.getValue()}
            </Link>
            {c.row.original.sku && <p className="truncate font-mono text-xs text-muted-foreground">SKU {c.row.original.sku}</p>}
          </div>
        ),
      }),
      col.accessor('itemType', { header: 'Type', cell: (c) => itemTypeLabel(c.getValue()) }),
      col.accessor('hsnSac', {
        header: 'HSN / SAC',
        cell: (c) => (c.getValue() ? <span className="font-mono text-xs"><span className="sr-only">{codeLabel(c.row.original.itemType)} </span>{c.getValue()}</span> : dash),
      }),
      col.accessor('sellingPrice', {
        header: 'Selling price',
        meta: { numeric: true },
        cell: (c) => (c.row.original.sellable ? <Money value={c.getValue()} /> : <span className="text-muted-foreground">Not sold</span>),
      }),
      col.accessor('purchasePrice', {
        header: 'Purchase price',
        meta: { numeric: true },
        cell: (c) => (c.row.original.purchasable ? <Money value={c.getValue()} /> : <span className="text-muted-foreground">Not bought</span>),
      }),
      col.accessor('stockOnHand', {
        header: 'Stock on hand',
        meta: { numeric: true },
        cell: (c) => (c.getValue() === null ? <span className="text-muted-foreground">Not tracked</span> : <span className="tabular">{formatQuantity(c.getValue())}{c.row.original.unit ? ` ${c.row.original.unit}` : ''}</span>),
      }),
      col.accessor('taxRateId', {
        header: 'GST rate',
        cell: (c) => {
          const id = c.getValue();
          if (!id) return <span className="text-muted-foreground">No GST</span>;
          const r = rates.data?.find((x) => x.id === id);
          if (r) return <span>{r.name}{!r.isActive && <span className="ml-1 text-xs text-muted-foreground">(inactive)</span>}</span>;
          return canSeeRates ? dash : <span className="text-muted-foreground">Set</span>;
        },
      }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
      col.accessor('createdAt', { header: 'Created', meta: { sortKey: 'createdAt', label: 'Created' }, cell: (c) => formatDate(c.getValue()) }),
    ],
    [rates.data, canSeeRates],
  );

  const filtered = lp.activeFilterCount > 0 || status !== 'active';
  const newButton = can('items', 'create') && (
    <Button asChild icon={<AddIcon />}>
      <Link to="/inventory/items/new">New item</Link>
    </Button>
  );
  return (
    <PageContainer>
      <PageHeader title="Items" description="Goods and services you sell or buy, with their prices, HSN/SAC codes and GST rates." actions={newButton} />
      <DataTable
        id="items"
        caption="Items list"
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
        rowClassName={(r) => (r.status === 'inactive' ? 'text-muted-foreground' : undefined)}
        toolbar={
          <>
            <TableSearch label="Search items" placeholder="Name, SKU or HSN/SAC" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter
              label="Status"
              value={status}
              includeAll={false}
              onChange={(v) => { lp.update({ status: v === 'active' ? undefined : v }); }}
              options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All statuses' }]}
            />
            <TableFilter label="Type" value={f.itemType} onChange={(v) => { lp.update({ itemType: v }); }} options={ITEM_TYPES} />
            <TableFilter label="Sellable" value={f.sellable} onChange={(v) => { lp.update({ sellable: v }); }} options={YES_NO} />
            <TableFilter label="Purchasable" value={f.purchasable} onChange={(v) => { lp.update({ purchasable: v }); }} options={YES_NO} />
            {filtered && (
              <Button variant="ghost" size="sm" onClick={lp.reset}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No items match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={<ItemsIcon />} title="No items yet" description="Add the goods and services you invoice and buy, so their prices and GST rates fill in on documents." action={newButton} />
          )
        }
      />
    </PageContainer>
  );
}
