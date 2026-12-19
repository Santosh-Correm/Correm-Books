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
import { financialYear, formatDate, todayIso } from '@/utils/dates';
import { formatQuantity } from '@/utils/money';
import { InventoryReportTabs } from '../components/inventory-report-tabs';
import { inventoryReportApi, stockKeys, type MovementSummaryQuery } from '../stock-api';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Stock movement summary for a period: opening, in, out and closing quantity (and FIFO value for all warehouses). */
export default function StockMovementReportPage() {
  const [params, setParams] = useSearchParams();
  const warehouses = useAllWarehouses();
  const fy = financialYear();
  const fromParam = params.get('from') ?? '';
  const toParam = params.get('to') ?? '';
  const from = DATE.test(fromParam) ? fromParam : fy.from;
  const to = DATE.test(toParam) ? toParam : todayIso();
  const warehouseId = params.get('warehouseId') ?? '';
  const valid = from <= to;
  const query: MovementSummaryQuery = { from, to, ...(warehouseId ? { warehouseId } : {}) };
  const q = useQuery({ queryKey: stockKeys.report('movement-summary', query), queryFn: ({ signal }) => inventoryReportApi.movementSummary(query, signal), placeholderData: keepPreviousData, enabled: valid });
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  return (
    <PageContainer>
      <PageHeader
        title="Stock movement summary"
        description="Opening stock, goods in, goods out and closing stock of each item for a period."
        breadcrumbs={[{ label: 'Stock & Warehouses', to: '/inventory/stock' }, { label: 'Stock movement summary' }]}
        actions={<Button variant="outline" icon={<PrintIcon />} onClick={() => { window.print(); }}>Print</Button>}
      />
      <InventoryReportTabs current="movement-summary" />
      <div className="mb-4 flex flex-wrap items-end gap-4 print-hidden">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="movements-from">From</Label>
          <Input id="movements-from" type="date" value={from} onChange={(e) => { set('from', e.target.value || null); }} className="w-44" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="movements-to">To</Label>
          <Input id="movements-to" type="date" value={to} min={from} onChange={(e) => { set('to', e.target.value || null); }} className="w-44" />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="movements-warehouse">Warehouse</Label>
          <NativeSelect id="movements-warehouse" value={warehouseId} onChange={(e) => { set('warehouseId', e.target.value || null); }} className="min-w-48">
            <option value="">All warehouses</option>
            {(warehouses.data ?? []).map((w) => <option key={w.id} value={w.id}>{warehouseLabel(w)}</option>)}
          </NativeSelect>
        </div>
      </div>
      {!valid ? (
        <InlineAlert tone="warning" title="Check the period">The end date cannot be before the start date.</InlineAlert>
      ) : (
        <ReportFrame query={q} enabled={valid}>
          {(data) => (
            <>
              <p className="border-b border-border px-5 py-3 text-xs text-muted-foreground">
                {formatDate(data.from)} to {formatDate(data.to)}.{' '}
                {data.warehouseId
                  ? 'For one warehouse, transfers in and out count as goods in and out; values are not shown because transfers carry no cost.'
                  : 'Transfers between warehouses are left out (they change no total). Value adjustments show as value in or out with no quantity.'}
              </p>
              {data.rows.length === 0 ? (
                <EmptyState title="No stock movements" description="No item that tracks inventory had stock or movements in this period." />
              ) : (
                <Table caption={`Stock movements ${formatDate(data.from)} to ${formatDate(data.to)}`}>
                  <THead>
                    <TR>
                      <TH>Item</TH>
                      <TH numeric>Opening</TH>
                      {!data.warehouseId && <TH numeric>Opening value</TH>}
                      <TH numeric>In</TH>
                      {!data.warehouseId && <TH numeric>Value in</TH>}
                      <TH numeric>Out</TH>
                      {!data.warehouseId && <TH numeric>Value out</TH>}
                      <TH numeric>Closing</TH>
                      {!data.warehouseId && <TH numeric>Closing value</TH>}
                    </TR>
                  </THead>
                  <TBody>
                    {data.rows.map((r) => (
                      <TR key={r.itemId}>
                        <TD><Link to={`/inventory/items/${r.itemId}?tab=stock`} className="font-medium text-accent hover:underline">{r.name}</Link></TD>
                        <TD numeric className="tabular">{formatQuantity(r.openingQuantity)}</TD>
                        {!data.warehouseId && <TD numeric><Money value={r.openingValue} /></TD>}
                        <TD numeric className="tabular">{formatQuantity(r.inQuantity)}</TD>
                        {!data.warehouseId && <TD numeric><Money value={r.inValue} /></TD>}
                        <TD numeric className="tabular">{formatQuantity(r.outQuantity)}</TD>
                        {!data.warehouseId && <TD numeric><Money value={r.outValue} /></TD>}
                        <TD numeric className="tabular font-medium">{formatQuantity(r.closingQuantity)}{r.unit ? ` ${r.unit}` : ''}</TD>
                        {!data.warehouseId && <TD numeric><Money value={r.closingValue} /></TD>}
                      </TR>
                    ))}
                  </TBody>
                  {data.totals && (
                    <TFoot>
                      <TR>
                        <TD colSpan={2}>Total value</TD>
                        <TD numeric><Money value={data.totals.openingValue} /></TD>
                        <TD />
                        <TD numeric><Money value={data.totals.inValue} /></TD>
                        <TD />
                        <TD numeric><Money value={data.totals.outValue} /></TD>
                        <TD />
                        <TD numeric><Money value={data.totals.closingValue} /></TD>
                      </TR>
                    </TFoot>
                  )}
                </Table>
              )}
            </>
          )}
        </ReportFrame>
      )}
    </PageContainer>
  );
}
