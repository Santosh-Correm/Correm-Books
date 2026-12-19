import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { useAllWarehouses } from '@/components/common/warehouses';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AddIcon, ItemsIcon, PendingIcon, ReportsIcon, TransferIcon, WarningIcon } from '@/constants/icons';
import { formatQuantity } from '@/utils/money';
import { inventoryReportApi, stockKeys, transferApi } from '../stock-api';

/** Stock & Warehouses overview: what is on hand where, what is low, what is in transit, and its value (FIFO). */
export default function StockPage() {
  const { can } = useSession();
  const canReports = can('reports', 'view');
  const summary = useQuery({ queryKey: stockKeys.report('inventory-summary', {}), queryFn: ({ signal }) => inventoryReportApi.summary({}, signal) });
  const valuation = useQuery({ queryKey: stockKeys.report('valuation', {}), queryFn: ({ signal }) => inventoryReportApi.valuation({}, signal), enabled: canReports });
  const inTransit = useQuery({ queryKey: stockKeys.transferList({ status: 'in_transit', page: 1, pageSize: 5 }), queryFn: ({ signal }) => transferApi.list({ status: 'in_transit', page: 1, pageSize: 5 }, signal) });
  const warehouses = useAllWarehouses();

  const rows = summary.data?.rows ?? [];
  const low = rows.filter((r) => r.lowStock);
  const active = (warehouses.data ?? []).filter((w) => w.status === 'active');
  const actions = (
    <>
      {can('items', 'create') && (
        <Button variant="outline" asChild icon={<TransferIcon />}>
          <Link to="/inventory/transfer-orders/new">New transfer order</Link>
        </Button>
      )}
      {can('items', 'create') && (
        <Button asChild icon={<AddIcon />}>
          <Link to="/inventory/adjustments/new">New adjustment</Link>
        </Button>
      )}
    </>
  );

  return (
    <PageContainer>
      <PageHeader
        title="Stock & Warehouses"
        description="Stock of the items that track inventory, per warehouse, valued first-in first-out. Bills bring stock in, invoices take it out at cost; credit notes, vendor credits, adjustments and transfers move it too."
        breadcrumbs={[{ label: 'Inventory', to: '/inventory/items' }, { label: 'Stock & Warehouses' }]}
        actions={actions}
      />

      {valuation.data?.ledger && !valuation.data.ledger.matches && (
        <InlineAlert tone="warning" className="mb-6" title="Inventory Asset does not agree with the stock value">
          The ledger shows <Money value={valuation.data.ledger.balance} /> against a stock value of <Money value={valuation.data.totalValue} /> (difference <Money value={valuation.data.ledger.difference} />). Something other than stock was posted to an inventory account.{' '}
          <Link to="/inventory/reports/valuation" className="font-medium text-accent hover:underline">Open the valuation report</Link>
        </InlineAlert>
      )}

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Items tracking stock" icon={<ItemsIcon />} value={summary.isPending ? '…' : String(summary.data?.totals.items ?? 0)} empty={(summary.data?.totals.items ?? 0) === 0} to="/inventory/reports/inventory-summary" />
        <StatTile label="At or below reorder level" icon={<WarningIcon />} value={summary.isPending ? '…' : String(summary.data?.totals.lowStock ?? 0)} empty={(summary.data?.totals.lowStock ?? 0) === 0} to="/inventory/reports/inventory-summary?lowStock=true" />
        <StatTile label="Transfers in transit" icon={<PendingIcon />} value={inTransit.isPending ? '…' : String(inTransit.data?.meta.total ?? 0)} empty={(inTransit.data?.meta.total ?? 0) === 0} to="/inventory/transfer-orders?status=in_transit" />
        {canReports ? (
          <StatTile label="Stock value (FIFO)" icon={<ReportsIcon />} value={valuation.isPending ? '…' : <Money value={valuation.data?.totalValue ?? '0'} />} to="/inventory/reports/valuation" hint={valuation.data?.ledger?.matches ? 'Agrees with Inventory Asset' : undefined} />
        ) : (
          <StatTile label="Active warehouses" icon={<ItemsIcon />} value={String(active.length)} to="/inventory/warehouses" />
        )}
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="space-y-6 xl:col-span-2">
          <Card>
            <CardHeader title="Stock on hand" description="Quantities per warehouse today; stock in transit belongs to no warehouse until it is received." />
            {summary.isPending ? (
              <CardBody><Skeleton className="h-32 w-full" /></CardBody>
            ) : summary.error ? (
              <CardBody><ErrorState error={summary.error} onRetry={() => void summary.refetch()} /></CardBody>
            ) : rows.length === 0 ? (
              <EmptyState
                icon={<ItemsIcon />}
                title="No item tracks inventory yet"
                description="Edit a goods item and tick “Track inventory”, then enter its opening stock or record a bill."
                action={<Button variant="secondary" asChild><Link to="/inventory/items?itemType=goods">Go to items</Link></Button>}
              />
            ) : (
              <Table caption="Stock on hand by warehouse">
                <THead>
                  <TR>
                    <TH>Item</TH>
                    {summary.data.warehouses.map((w) => <TH key={w.id} numeric>{w.name}</TH>)}
                    <TH numeric>In transit</TH>
                    <TH numeric>On hand</TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.slice(0, 15).map((r) => (
                    <TR key={r.itemId}>
                      <TD>
                        <Link to={`/inventory/items/${r.itemId}?tab=stock`} className="font-medium text-accent hover:underline">{r.name}</Link>
                        {r.lowStock && <Badge tone="warning" className="ml-2">Low stock</Badge>}
                      </TD>
                      {r.byWarehouse.map((b) => <TD key={b.warehouseId} numeric className="tabular">{formatQuantity(b.quantity)}</TD>)}
                      <TD numeric className="tabular">{formatQuantity(r.inTransit)}</TD>
                      <TD numeric className="tabular font-medium">{formatQuantity(r.stockOnHand)}{r.unit ? ` ${r.unit}` : ''}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
            {rows.length > 15 && (
              <CardBody className="border-t border-border pt-3">
                <Link to="/inventory/reports/inventory-summary" className="text-sm font-medium text-accent hover:underline">All {String(rows.length)} items in the inventory summary</Link>
              </CardBody>
            )}
          </Card>
          {low.length > 0 && (
            <Card>
              <CardHeader title="Reorder" description="Items at or below their reorder level (stock on hand in all warehouses)." />
              <Table caption="Items to reorder">
                <THead>
                  <TR>
                    <TH>Item</TH>
                    <TH numeric>On hand</TH>
                    <TH numeric>Reorder level</TH>
                  </TR>
                </THead>
                <TBody>
                  {low.slice(0, 10).map((r) => (
                    <TR key={r.itemId}>
                      <TD><Link to={`/inventory/items/${r.itemId}?tab=stock`} className="font-medium text-accent hover:underline">{r.name}</Link></TD>
                      <TD numeric className="tabular">{formatQuantity(r.stockOnHand)}{r.unit ? ` ${r.unit}` : ''}</TD>
                      <TD numeric className="tabular">{r.reorderLevel === null ? '—' : formatQuantity(r.reorderLevel)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Card>
          )}
        </div>
        <div className="space-y-6">
          <Card>
            <CardHeader title="Warehouses" action={<Button variant="link" size="sm" asChild><Link to="/inventory/warehouses">Manage</Link></Button>} />
            <CardBody>
              {warehouses.isPending ? (
                <Skeleton className="h-16 w-full" />
              ) : (
                <ul className="space-y-2 text-sm">
                  {(warehouses.data ?? []).map((w) => (
                    <li key={w.id} className="flex items-center justify-between gap-2">
                      <span className={w.status === 'inactive' ? 'text-muted-foreground' : 'text-foreground'}>{w.name}{w.city ? `, ${w.city}` : ''}</span>
                      {w.isPrimary ? <Badge tone="accent">Primary</Badge> : w.status === 'inactive' ? <Badge tone="neutral">Inactive</Badge> : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="In transit" />
            <CardBody>
              {inTransit.isPending ? (
                <Skeleton className="h-12 w-full" />
              ) : (inTransit.data?.items.length ?? 0) === 0 ? (
                <p className="text-sm text-muted-foreground">No goods are on the way between warehouses.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {inTransit.data?.items.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2">
                      <Link to={`/inventory/transfer-orders/${t.id}`} className="font-medium text-accent hover:underline">{t.transferNumber}</Link>
                      <span className="text-right text-muted-foreground">{t.fromWarehouse.name} → {t.toWarehouse.name}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Stock records and reports" />
            <CardBody>
              <ul className="space-y-2 text-sm">
                <li><Link to="/inventory/adjustments" className="text-accent hover:underline">Inventory adjustments</Link></li>
                <li><Link to="/inventory/transfer-orders" className="text-accent hover:underline">Transfer orders</Link></li>
                <li><Link to="/inventory/reports/inventory-summary" className="text-accent hover:underline">Inventory summary</Link></li>
                {canReports && <li><Link to="/inventory/reports/valuation" className="text-accent hover:underline">Inventory valuation</Link></li>}
                {canReports && <li><Link to="/inventory/reports/movement-summary" className="text-accent hover:underline">Stock movement summary</Link></li>}
              </ul>
              <p className="mt-3 text-xs text-muted-foreground">Stock can never go below zero in a warehouse on any date; a sale, transfer or adjustment that would do so is refused.</p>
            </CardBody>
          </Card>
        </div>
      </div>
    </PageContainer>
  );
}
