import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { useAllWarehouses, warehouseLabel } from '@/components/common/warehouses';
import { Money } from '@/components/data-display/money';
import { EmptyState, InlineAlert } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { PrintIcon } from '@/constants/icons';
import { ReportFrame } from '@/modules/reports/components/report-frame';
import { formatDate, todayIso } from '@/utils/dates';
import { formatMoney, formatQuantity } from '@/utils/money';
import { InventoryReportTabs } from '../components/inventory-report-tabs';
import { inventoryReportApi, stockKeys, type ValuationQuery } from '../stock-api';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Inventory valuation as of a date: quantity, FIFO value and average cost per item, checked against the Inventory Asset ledger. */
export default function InventoryValuationReportPage() {
  const [params, setParams] = useSearchParams();
  const warehouses = useAllWarehouses();
  const asOfParam = params.get('asOf') ?? '';
  const asOf = DATE.test(asOfParam) ? asOfParam : todayIso();
  const warehouseId = params.get('warehouseId') ?? '';
  const query: ValuationQuery = { asOf, ...(warehouseId ? { warehouseId } : {}) };
  const q = useQuery({ queryKey: stockKeys.report('valuation', query), queryFn: ({ signal }) => inventoryReportApi.valuation(query, signal), placeholderData: keepPreviousData });
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <PageContainer>
      <PageHeader
        title="Inventory valuation"
        description="What the stock on hand was worth on a date, valued first-in first-out from the stock ledger."
        breadcrumbs={[{ label: 'Stock & Warehouses', to: '/inventory/stock' }, { label: 'Inventory valuation' }]}
        actions={<Button variant="outline" icon={<PrintIcon />} onClick={() => { window.print(); }}>Print</Button>}
      />
      <InventoryReportTabs current="valuation" />
      <div className="mb-4 flex flex-wrap items-end gap-4 print-hidden">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="valuation-as-of">As of</Label>
          <Input id="valuation-as-of" type="date" value={asOf} onChange={(e) => { set('asOf', e.target.value || null); }} className="w-44" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="valuation-warehouse">Warehouse</Label>
          <NativeSelect id="valuation-warehouse" value={warehouseId} onChange={(e) => { set('warehouseId', e.target.value || null); }} className="min-w-48">
            <option value="">All warehouses</option>
            {(warehouses.data ?? []).map((w) => <option key={w.id} value={w.id}>{warehouseLabel(w)}</option>)}
          </NativeSelect>
        </div>
      </div>
      <ReportFrame query={q} enabled>
        {(data) => (
          <>
            {data.ledger && (
              <div className="border-b border-border p-4">
                {data.ledger.matches ? (
                  <InlineAlert tone="success" title="Agrees with the ledger">
                    Inventory Asset on {formatDate(data.asOf)}: {formatMoney(data.ledger.balance)}{data.ledger.accounts.length > 1 ? ` (${data.ledger.accounts.map((a) => a.name).join(', ')})` : ''}.
                  </InlineAlert>
                ) : (
                  <InlineAlert tone="warning" title="Does not agree with the ledger">
                    The inventory accounts show {formatMoney(data.ledger.balance)} on {formatDate(data.asOf)} against a stock value of {formatMoney(data.totalValue)}: a difference of {formatMoney(data.ledger.difference)}. Something other than stock (for example a manual journal) was posted to {data.ledger.accounts.map((a) => a.name).join(', ')}.
                  </InlineAlert>
                )}
              </div>
            )}
            {data.warehouseId && (
              <p className="border-b border-border px-5 py-3 text-xs text-muted-foreground">
                For one warehouse, the value is the item’s first-in first-out value shared by quantity (transfers carry no cost). The ledger check covers all warehouses only.
              </p>
            )}
            {data.rows.length === 0 ? (
              <EmptyState title="No stock on this date" description="No item that tracks inventory had stock on hand then." />
            ) : (
              <Table caption={`Inventory valuation as of ${formatDate(data.asOf)}`}>
                <THead>
                  <TR>
                    <TH>Item</TH>
                    <TH>SKU</TH>
                    <TH numeric>Quantity</TH>
                    <TH numeric>Average cost</TH>
                    <TH numeric>Value (FIFO)</TH>
                  </TR>
                </THead>
                <TBody>
                  {data.rows.map((r) => (
                    <TR key={r.itemId}>
                      <TD><Link to={`/inventory/items/${r.itemId}?tab=stock`} className="font-medium text-accent hover:underline">{r.name}</Link></TD>
                      <TD className="font-mono text-xs">{r.sku ?? ''}</TD>
                      <TD numeric className="tabular">{formatQuantity(r.quantity)}{r.unit ? ` ${r.unit}` : ''}</TD>
                      <TD numeric className="tabular">{r.averageCost === null ? '—' : formatMoney(r.averageCost, { decimals: 4 })}</TD>
                      <TD numeric><Money value={r.value} /></TD>
                    </TR>
                  ))}
                </TBody>
                <TFoot>
                  <TR>
                    <TD colSpan={4}>Total</TD>
                    <TD numeric><Money value={data.totalValue} /></TD>
                  </TR>
                </TFoot>
              </Table>
            )}
          </>
        )}
      </ReportFrame>
    </PageContainer>
  );
}
