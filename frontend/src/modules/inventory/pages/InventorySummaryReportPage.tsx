import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { useAllWarehouses, warehouseLabel } from '@/components/common/warehouses';
import { TableSearch } from '@/components/data-display/data-table';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { PrintIcon } from '@/constants/icons';
import { ReportFrame } from '@/modules/reports/components/report-frame';
import { formatQuantity } from '@/utils/money';
import { InventoryReportTabs } from '../components/inventory-report-tabs';
import { inventoryReportApi, stockKeys, type InventorySummaryQuery } from '../stock-api';

/** Inventory summary: quantity on hand per warehouse, in transit, reorder level (quantities only, no money). */
export default function InventorySummaryReportPage() {
  const [params, setParams] = useSearchParams();
  const warehouses = useAllWarehouses();
  const warehouseId = params.get('warehouseId') ?? '';
  const search = params.get('search') ?? '';
  const lowStock = params.get('lowStock') === 'true';
  const includeInactive = params.get('includeInactive') === 'true';
  const query: InventorySummaryQuery = {
    ...(warehouseId ? { warehouseId } : {}),
    ...(search ? { search } : {}),
    ...(lowStock ? { lowStock: 'true' as const } : {}),
    ...(includeInactive ? { includeInactive: 'true' as const } : {}),
  };
  const q = useQuery({ queryKey: stockKeys.report('inventory-summary', query), queryFn: ({ signal }) => inventoryReportApi.summary(query, signal), placeholderData: keepPreviousData });
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <PageContainer>
      <PageHeader
        title="Inventory summary"
        description="Stock on hand of every item that tracks inventory, per warehouse, with goods in transit and reorder levels."
        breadcrumbs={[{ label: 'Stock & Warehouses', to: '/inventory/stock' }, { label: 'Inventory summary' }]}
        actions={<Button variant="outline" icon={<PrintIcon />} onClick={() => { window.print(); }}>Print</Button>}
      />
      <InventoryReportTabs current="inventory-summary" />
      <div className="mb-4 flex flex-wrap items-end gap-4 print-hidden">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="summary-warehouse">Warehouse</Label>
          <NativeSelect id="summary-warehouse" value={warehouseId} onChange={(e) => { set('warehouseId', e.target.value || null); }} className="min-w-48">
            <option value="">All warehouses</option>
            {(warehouses.data ?? []).map((w) => <option key={w.id} value={w.id}>{warehouseLabel(w)}</option>)}
          </NativeSelect>
        </div>
        <TableSearch label="Search items" placeholder="Name or SKU" value={search} onChange={(v) => { set('search', v || null); }} />
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={lowStock} onChange={(e) => { set('lowStock', e.target.checked ? 'true' : null); }} />
          At or below reorder level only
        </label>
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={includeInactive} onChange={(e) => { set('includeInactive', e.target.checked ? 'true' : null); }} />
          Include inactive items
        </label>
      </div>
      <ReportFrame query={q} enabled>
        {(data) =>
          data.rows.length === 0 ? (
            <EmptyState title={lowStock ? 'Nothing is at or below its reorder level' : 'No items track inventory'} description={lowStock ? 'Every item has more stock on hand than its reorder level.' : 'Tick “Track inventory” on a goods item to see its stock here.'} />
          ) : (
            <Table caption={`Inventory summary${warehouseId ? ` · ${data.warehouses[0]?.name ?? ''}` : ''}`}>
              <THead>
                <TR>
                  <TH>Item</TH>
                  <TH>SKU</TH>
                  {data.warehouses.map((w) => <TH key={w.id} numeric>{w.name}</TH>)}
                  {!warehouseId && <TH numeric>In transit</TH>}
                  {!warehouseId && <TH numeric>Stock on hand</TH>}
                  <TH numeric>Reorder level</TH>
                </TR>
              </THead>
              <TBody>
                {data.rows.map((r) => (
                  <TR key={r.itemId} className={r.status === 'inactive' ? 'text-muted-foreground' : undefined}>
                    <TD>
                      <Link to={`/inventory/items/${r.itemId}?tab=stock`} className="font-medium text-accent hover:underline">{r.name}</Link>
                      {r.lowStock && <Badge tone="warning" className="ml-2">Low stock</Badge>}
                      {r.status === 'inactive' && <Badge tone="neutral" className="ml-2">Inactive</Badge>}
                    </TD>
                    <TD className="font-mono text-xs">{r.sku ?? ''}</TD>
                    {r.byWarehouse.map((b) => <TD key={b.warehouseId} numeric className="tabular">{formatQuantity(b.quantity)}</TD>)}
                    {!warehouseId && <TD numeric className="tabular">{formatQuantity(r.inTransit)}</TD>}
                    {!warehouseId && <TD numeric className="tabular font-medium">{formatQuantity(r.stockOnHand)}{r.unit ? ` ${r.unit}` : ''}</TD>}
                    <TD numeric className="tabular">{r.reorderLevel === null ? '—' : formatQuantity(r.reorderLevel)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )
        }
      </ReportFrame>
      <p className="mt-3 text-xs text-muted-foreground">Quantities as of today. Low stock compares the stock on hand in all warehouses with the item’s reorder level.</p>
    </PageContainer>
  );
}
