import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { isStockProblem, StockProblemAlert } from '@/components/common/stock-problem';
import { useActiveWarehouses } from '@/components/common/warehouses';
import { Pagination } from '@/components/data-display/data-table';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { EditIcon } from '@/constants/icons';
import { formatDate, todayIso } from '@/utils/dates';
import { dec, formatMoney, formatQuantity, toAmount } from '@/utils/money';
import type { Item } from '../api';
import { movementSourceLabel, movementSourcePath, movementSourceResource, stockApi, stockKeys, type ItemStock, type MovementQuery } from '../stock-api';

const QTY = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/;
const UNIT_COST = /^(0|[1-9]\d{0,13})(\.\d{1,6})?$/;
const costText = (v: string) => formatMoney(v, { decimals: Math.min(6, Math.max(2, dec(v).decimalPlaces())) });

/** Stock tab of an item: by warehouse, opening stock, and every movement (from the backend's FIFO stock ledger). */
export function ItemStockPanel({ item }: { item: Item }) {
  const { can } = useSession();
  const stock = useQuery({ queryKey: stockKeys.item(item.id), queryFn: ({ signal }) => stockApi.item(item.id, signal) });
  const [openingOpen, setOpeningOpen] = useState(false);
  if (!item.trackInventory) {
    return (
      <Card>
        <EmptyState
          title="This item does not track inventory"
          description={item.itemType === 'goods' ? 'Edit the item and tick “Track inventory” to count its stock per warehouse. This is possible only before the item is used on approved documents.' : 'Services have no stock.'}
          action={item.itemType === 'goods' && can('items', 'edit') ? <Button variant="secondary" asChild><Link to={`/inventory/items/${item.id}/edit`}>Edit item</Link></Button> : undefined}
        />
      </Card>
    );
  }
  if (stock.isPending) return <Skeleton className="h-48 w-full" />;
  if (stock.error) return <ErrorState error={stock.error} onRetry={() => void stock.refetch()} />;
  const s = stock.data;
  const unit = s.unit ? ` ${s.unit}` : '';
  return (
    <div className="space-y-6">
      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Stock by warehouse" description="Quantities today; the value is the item’s first-in first-out value shared by quantity." />
          <Table caption={`Stock of ${item.name} by warehouse`}>
            <THead>
              <TR>
                <TH>Warehouse</TH>
                <TH numeric>Quantity</TH>
                <TH numeric>Value</TH>
              </TR>
            </THead>
            <TBody>
              {s.warehouses.map((w) => (
                <TR key={w.warehouseId} className={w.status === 'inactive' ? 'text-muted-foreground' : undefined}>
                  <TD>
                    {w.warehouseName}
                    {w.isPrimary && <Badge tone="accent" className="ml-2">Primary</Badge>}
                  </TD>
                  <TD numeric className="tabular">{formatQuantity(w.quantity)}{unit}</TD>
                  <TD numeric><Money value={w.value} /></TD>
                </TR>
              ))}
              {dec(s.inTransit).gt(0) && (
                <TR>
                  <TD className="text-muted-foreground">In transit between warehouses</TD>
                  <TD numeric className="tabular">{formatQuantity(s.inTransit)}{unit}</TD>
                  <TD numeric><Money value={s.inTransitValue} /></TD>
                </TR>
              )}
            </TBody>
            <TFoot>
              <TR>
                <TD>Total</TD>
                <TD numeric className="tabular">{formatQuantity(s.totalQuantity)}{unit}</TD>
                <TD numeric><Money value={s.totalValue} /></TD>
              </TR>
            </TFoot>
          </Table>
        </Card>
        <Card>
          <CardHeader title="Summary" />
          <CardBody>
            <DescriptionList
              columns={1}
              items={[
                { label: 'Stock on hand', value: <span className="tabular">{formatQuantity(s.stockOnHand)}{unit}{s.lowStock && <Badge tone="warning" className="ml-2">Low stock</Badge>}</span> },
                { label: 'Average cost', value: s.averageCost === null ? '—' : formatMoney(s.averageCost, { decimals: 4 }) },
                { label: 'Reorder level', value: s.reorderLevel === null ? 'Not set' : `${formatQuantity(s.reorderLevel)}${unit}` },
              ]}
            />
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Opening stock"
          description="Stock on hand when you started using CORREM BOOKS, per warehouse. Posted to Inventory Asset against Opening Balance Offset; changing it re-costs later sales."
          action={
            can('items', 'approve') && (
              <Button variant="outline" size="sm" icon={<EditIcon />} onClick={() => { setOpeningOpen(true); }}>
                {s.opening ? 'Change opening stock' : 'Enter opening stock'}
              </Button>
            )
          }
        />
        <CardBody>
          {s.opening ? (
            <Table caption="Opening stock">
              <THead>
                <TR>
                  <TH>Warehouse</TH>
                  <TH numeric>Quantity</TH>
                  <TH numeric>Cost per unit</TH>
                  <TH numeric>Value</TH>
                </TR>
              </THead>
              <TBody>
                {s.opening.lines.map((l) => (
                  <TR key={l.warehouseId}>
                    <TD>{l.warehouseName}</TD>
                    <TD numeric className="tabular">{formatQuantity(l.quantity)}{unit}</TD>
                    <TD numeric className="tabular">{costText(l.unitCost)}</TD>
                    <TD numeric><Money value={l.value} /></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          ) : (
            <p className="text-sm text-muted-foreground">No opening stock entered.</p>
          )}
          {s.opening && <p className="mt-2 text-xs text-muted-foreground">As of {formatDate(s.opening.asOfDate)}.</p>}
        </CardBody>
      </Card>

      <MovementHistory item={item} unit={unit} />
      {openingOpen && <OpeningStockDialog item={item} stock={s} onClose={() => { setOpeningOpen(false); }} />}
    </div>
  );
}

function MovementHistory({ item, unit }: { item: Item; unit: string }) {
  const { can } = useSession();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const query: MovementQuery = { page, pageSize };
  const q = useQuery({ queryKey: stockKeys.movements(item.id, query), queryFn: ({ signal }) => stockApi.movements(item.id, query, signal), placeholderData: keepPreviousData });
  return (
    <Card>
      <CardHeader title="Stock movements" description="Every change of stock, newest first. Values are first-in first-out costs and are recalculated when a backdated document changes them." />
      {q.isPending ? (
        <CardBody><Skeleton className="h-32 w-full" /></CardBody>
      ) : q.error ? (
        <CardBody><ErrorState error={q.error} onRetry={() => void q.refetch()} /></CardBody>
      ) : q.data.items.length === 0 ? (
        <EmptyState title="No stock movements yet" description="Opening stock, bills, invoices, credit notes, vendor credits, adjustments and transfers appear here." />
      ) : (
        <>
          <Table caption={`Stock movements of ${item.name}`}>
            <THead>
              <TR>
                <TH>Date</TH>
                <TH>Source</TH>
                <TH>Warehouse</TH>
                <TH numeric>Quantity</TH>
                <TH numeric>Cost per unit</TH>
                <TH numeric>Value</TH>
              </TR>
            </THead>
            <TBody>
              {q.data.items.map((m) => {
                const label = movementSourceLabel(m.sourceType);
                const number = m.sourceType === 'opening' ? null : m.sourceNumber;
                const linked = m.sourceType !== 'opening' && can(movementSourceResource(m.sourceType), 'view');
                const transfer = m.sourceType === 'transfer_in' || m.sourceType === 'transfer_out';
                return (
                  <TR key={m.id}>
                    <TD>{formatDate(m.date)}</TD>
                    <TD>
                      <span className="text-muted-foreground">{label}</span>
                      {number && (linked ? <Link to={movementSourcePath(m.sourceType, m.sourceId)} className="ml-1 font-medium text-accent hover:underline">{number}</Link> : <span className="ml-1 font-medium">{number}</span>)}
                    </TD>
                    <TD>{m.warehouse.name}</TD>
                    <TD numeric className="tabular">{dec(m.quantity).gt(0) ? '+' : ''}{formatQuantity(m.quantity)}{dec(m.quantity).isZero() ? '' : unit}</TD>
                    <TD numeric className="tabular">{m.unitCost !== null && !transfer ? costText(m.unitCost) : !dec(m.quantity).isZero() && !transfer ? costText(toAmount(dec(m.value).dividedBy(dec(m.quantity)).abs(), 6)) : '—'}</TD>
                    <TD numeric>{transfer ? <span className="text-muted-foreground">No cost</span> : <Money value={m.value} signed />}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
          <Pagination meta={q.data.meta} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
        </>
      )}
    </Card>
  );
}

interface OpeningLine {
  warehouseId: string;
  warehouseName: string;
  quantity: string;
  unitCost: string;
}

/** Replaces the opening stock (one line per active warehouse; empty lines are left out). */
function OpeningStockDialog({ item, stock, onClose }: { item: Item; stock: ItemStock; onClose: () => void }) {
  const qc = useQueryClient();
  const warehouses = useActiveWarehouses();
  const existing = new Map((stock.opening?.lines ?? []).map((l) => [l.warehouseId, l]));
  const [asOfDate, setAsOfDate] = useState(stock.opening?.asOfDate ?? todayIso());
  const [lines, setLines] = useState<OpeningLine[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const rows: OpeningLine[] =
    lines ??
    (warehouses.data ?? []).map((w) => {
      const e = existing.get(w.id);
      return { warehouseId: w.id, warehouseName: w.name, quantity: e ? dec(e.quantity).toString() : '', unitCost: e ? dec(e.unitCost).toString() : item.purchasePrice ? dec(item.purchasePrice).toString() : '' };
    });
  const setRow = (id: string, patch: Partial<OpeningLine>) => {
    setLines(rows.map((r) => (r.warehouseId === id ? { ...r, ...patch } : r)));
    setProblems((p) => { const { [id]: _gone, ...rest } = p; return rest; });
  };
  const save = useMutation({
    mutationFn: () =>
      stockApi.setOpening(item.id, {
        asOfDate,
        lines: rows.filter((r) => r.quantity.trim() && !dec(r.quantity.trim()).isZero()).map((r) => ({ warehouseId: r.warehouseId, quantity: r.quantity.trim(), unitCost: r.unitCost.trim() })),
      }),
    onSuccess: (next) => {
      qc.setQueryData(stockKeys.item(item.id), next);
      void qc.invalidateQueries({ queryKey: stockKeys.all });
      void qc.invalidateQueries({ queryKey: ['items'] });
      void qc.invalidateQueries({ queryKey: ['journals'] });
      notify.success('Opening stock saved', item.name);
      onClose();
    },
    onError: (e) => { setError(e); },
  });
  const submit = () => {
    const p: Record<string, string> = {};
    for (const r of rows) {
      const q = r.quantity.trim();
      if (!q) continue;
      if (!QTY.test(q)) p[r.warehouseId] = 'Quantity: a number with up to 6 decimals';
      else if (!UNIT_COST.test(r.unitCost.trim())) p[r.warehouseId] = 'Cost per unit: a number with up to 6 decimals';
    }
    setProblems(p);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) { setError(new Error('Enter the date of the opening stock.')); return; }
    if (Object.keys(p).length > 0) { setError(new Error('Some lines need attention. They are marked below.')); return; }
    setError(null);
    save.mutate();
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !save.isPending) onClose(); }}>
      <DialogContent
        title={`Opening stock of ${item.name}`}
        description="Quantity and cost per unit on hand in each warehouse on the opening date. Leave a warehouse empty for none; clear every line to remove the opening stock."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
            <Button onClick={submit} loading={save.isPending}>Save opening stock</Button>
          </>
        }
      >
        <div className="space-y-4">
          {error !== null && (isStockProblem(error) ? <StockProblemAlert error={error} /> : <InlineAlert tone="danger" title="Not saved">{asApiError(error).message}</InlineAlert>)}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="opening-as-of" required>Opening date</Label>
            <Input id="opening-as-of" type="date" value={asOfDate} onChange={(e) => { setAsOfDate(e.target.value); }} className="w-48" />
            <p className="text-xs text-muted-foreground">Usually the day before your first transaction. A date in a locked period is refused.</p>
          </div>
          {warehouses.isPending ? (
            <Skeleton className="h-24 w-full" />
          ) : (
            <Table caption="Opening stock per warehouse">
              <THead>
                <TR>
                  <TH>Warehouse</TH>
                  <TH className="w-40">Quantity</TH>
                  <TH className="w-40">Cost per unit (₹)</TH>
                  <TH numeric>Value</TH>
                </TR>
              </THead>
              <TBody>
                {rows.map((r) => {
                  const err = problems[r.warehouseId];
                  const errId = `opening-${r.warehouseId}-error`;
                  const value = QTY.test(r.quantity.trim()) && UNIT_COST.test(r.unitCost.trim()) ? toAmount(dec(r.quantity.trim()).times(dec(r.unitCost.trim()))) : null;
                  return (
                    <TR key={r.warehouseId}>
                      <TD>{r.warehouseName}</TD>
                      <TD>
                        <Input aria-label={`Opening quantity in ${r.warehouseName}`} inputMode="decimal" autoComplete="off" className="tabular" value={r.quantity} placeholder="0" aria-invalid={err ? true : undefined} aria-describedby={err ? errId : undefined} onChange={(e) => { setRow(r.warehouseId, { quantity: e.target.value }); }} />
                        {err && <p id={errId} className="mt-1 text-xs font-medium text-danger">{err}</p>}
                      </TD>
                      <TD>
                        <Input aria-label={`Cost per unit in ${r.warehouseName}`} inputMode="decimal" autoComplete="off" className="tabular" value={r.unitCost} aria-invalid={err ? true : undefined} aria-describedby={err ? errId : undefined} onChange={(e) => { setRow(r.warehouseId, { unitCost: e.target.value }); }} />
                      </TD>
                      <TD numeric>{value === null ? '—' : <Money value={value} />}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
          <p className="text-xs text-muted-foreground">The value shown is a preview; the server computes and posts the amounts.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
