import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, unwrapPage } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { isStockProblem, StockProblemAlert } from '@/components/common/stock-problem';
import { useAllWarehouses, warehouseLabel } from '@/components/common/warehouses';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormActions, FormField } from '@/components/forms/form-field';
import { SearchableSelect } from '@/components/forms/searchable-select';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AddIcon, DeleteIcon } from '@/constants/icons';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { todayIso } from '@/utils/dates';
import { dec, formatQuantity } from '@/utils/money';
import { stockApi, stockKeys, transferApi, type TransferCreateBody, type TransferOrder } from '../stock-api';

const BASE = '/inventory/transfer-orders';
const QUANTITY = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/;
const NUMBER = /^[A-Za-z0-9/_-]{1,40}$/;
const MAX_LINES = 200;

/** New / edit (drafts only) a transfer order between two of the organisation's warehouses. */
export default function TransferFormPage() {
  const { id } = useParams();
  const existing = useQuery({
    queryKey: [...stockKeys.transfer(id ?? ''), 'form'],
    queryFn: ({ signal }) => transferApi.get(id ?? '', signal),
    enabled: !!id,
    gcTime: 0,
  });
  const warehouses = useAllWarehouses();
  if ((id && existing.isPending) || warehouses.isPending) return <PageLoader />;
  if (id && existing.error) return <PageContainer><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></PageContainer>;
  if (warehouses.error) return <PageContainer><ErrorState error={warehouses.error} onRetry={() => void warehouses.refetch()} /></PageContainer>;
  const t = existing.data;
  if (t && t.status !== 'draft') {
    return (
      <PageContainer width="form">
        <PageHeader title={`Edit ${t.transferNumber}`} breadcrumbs={[{ label: 'Transfer orders', to: BASE }, { label: t.transferNumber, to: `${BASE}/${t.id}` }]} />
        <InlineAlert tone="warning" title="This transfer order can no longer be edited">
          Only drafts can be changed. Its status is “{t.status.replace(/_/g, ' ')}”: use the actions on the transfer order instead (for example void it and create a new one).
        </InlineAlert>
      </PageContainer>
    );
  }
  return <TransferForm key={t ? `${t.id}-${String(t.version)}` : 'new'} existing={t} />;
}

interface Line {
  key: string;
  itemId: string;
  itemLabel?: string | undefined;
  unit: string | null;
  quantity: string;
  description: string;
}

interface Problems {
  number?: string;
  transferDate?: string;
  fromWarehouseId?: string;
  toWarehouseId?: string;
  reason?: string;
  lines?: string;
}

let lineSeq = 0;
const newKey = () => `line-${String(++lineSeq)}`;
const emptyLine = (): Line => ({ key: newKey(), itemId: '', unit: null, quantity: '', description: '' });

type Then = 'none' | 'initiate' | 'transfer';

function TransferForm({ existing }: { existing: TransferOrder | undefined }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useSession();
  const canMove = can('items', 'edit');
  const warehouses = useAllWarehouses();
  const active = (warehouses.data ?? []).filter((w) => w.status === 'active');
  const primary = active.find((w) => w.isPrimary);

  const [number, setNumber] = useState(existing?.transferNumber ?? '');
  const [transferDate, setTransferDate] = useState(existing?.transferDate ?? todayIso());
  const [fromWarehouseId, setFrom] = useState(existing?.fromWarehouse.id ?? primary?.id ?? '');
  const [toWarehouseId, setTo] = useState(existing?.toWarehouse.id ?? active.find((w) => w.id !== (primary?.id ?? ''))?.id ?? '');
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [lines, setLines] = useState<Line[]>(
    existing ? existing.lines.map((l) => ({ key: newKey(), itemId: l.item.id, itemLabel: l.item.name, unit: l.item.unit, quantity: dec(l.quantity).toString(), description: l.description ?? '' })) : [emptyLine()],
  );
  const [problems, setProblems] = useState<Problems>({});
  const [lineProblems, setLineProblems] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<unknown>(null);
  const [dirty, setDirty] = useState(false);
  const [done, setDone] = useState(false);

  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setDirty(true); };
  const patchLine = (key: string, patch: Partial<Line>) => {
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
    setLineProblems((p) => { const { [key]: _gone, ...rest } = p; return rest; });
    setDirty(true);
  };
  const removeLine = (key: string) => {
    setLines((ls) => (ls.length === 1 ? [emptyLine()] : ls.filter((l) => l.key !== key)));
    setLineProblems((p) => { const { [key]: _gone, ...rest } = p; return rest; });
    setDirty(true);
  };

  /** The same rules as the backend (transfer-order prepare), checked before saving. */
  const check = (): boolean => {
    const p: Problems = {};
    if (number.trim() && !NUMBER.test(number.trim())) p.number = 'Letters, digits, "/", "_" and "-" only (at most 40)';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate)) p.transferDate = 'Enter the transfer date';
    if (!fromWarehouseId) p.fromWarehouseId = 'Choose the warehouse the goods leave';
    if (!toWarehouseId) p.toWarehouseId = 'Choose the warehouse the goods go to';
    else if (toWarehouseId === fromWarehouseId) p.toWarehouseId = 'Choose a warehouse other than the source';
    if (reason.trim().length > 500) p.reason = 'At most 500 characters';
    const lp: Record<string, string> = {};
    const seen = new Set<string>();
    const used = lines.filter((l) => l.itemId || l.quantity.trim() || l.description.trim());
    for (const l of used) {
      const q = l.quantity.trim();
      if (!l.itemId) lp[l.key] = 'Choose the item';
      else if (seen.has(l.itemId)) lp[l.key] = 'This item is already on another line';
      else if (!q) lp[l.key] = 'Enter the quantity to transfer';
      else if (!QUANTITY.test(q)) lp[l.key] = 'Use a quantity with up to 6 decimals';
      else if (!dec(q).gt(0)) lp[l.key] = 'The quantity must be greater than zero';
      else if (l.description.trim().length > 500) lp[l.key] = 'Description: at most 500 characters';
      if (l.itemId) seen.add(l.itemId);
    }
    if (used.length === 0) p.lines = 'Add at least one item to transfer.';
    if (used.length > MAX_LINES) p.lines = `At most ${String(MAX_LINES)} lines.`;
    setProblems(p);
    setLineProblems(lp);
    return Object.keys(p).length === 0 && Object.keys(lp).length === 0;
  };

  const body = (): TransferCreateBody => ({
    ...(number.trim() ? { transferNumber: number.trim() } : {}),
    transferDate,
    fromWarehouseId,
    toWarehouseId,
    reason: reason.trim() || null,
    lines: lines.filter((l) => l.itemId).map((l) => ({ itemId: l.itemId, quantity: l.quantity.trim(), description: l.description.trim() || null })),
  });

  const save = useMutation({
    mutationFn: async ({ then }: { then: Then }) => {
      const b = body();
      const saved = existing ? await transferApi.update(existing.id, { ...b, version: existing.version }) : await transferApi.create(b);
      if (then === 'none') return { saved, followUp: null };
      try {
        const moved = then === 'initiate' ? await transferApi.initiate(saved.id, saved.version) : await transferApi.transfer(saved.id, saved.version);
        return { saved: moved, followUp: null };
      } catch (err) {
        return { saved, followUp: asApiError(err) };
      }
    },
    onSuccess: ({ saved, followUp }, { then }) => {
      setDone(true);
      void qc.invalidateQueries({ queryKey: stockKeys.all });
      void qc.invalidateQueries({ queryKey: ['items'] });
      if (followUp) {
        notify.error(followUp, `Transfer order saved as draft, but it could not be ${then === 'initiate' ? 'initiated' : 'transferred'}`);
        // The detail page explains the refusal in place (for example which item is short, where and when).
        void navigate(`${BASE}/${saved.id}`, { state: { ...AFTER_SAVE, followUp: { status: followUp.status, code: followUp.code, message: followUp.message, details: followUp.details } } });
        return;
      }
      const what = then === 'initiate' ? ' · in transit' : then === 'transfer' ? ' · transferred' : '';
      notify.success(`${existing ? 'Transfer order updated' : 'Transfer order saved'}${what}`, saved.transferNumber);
      void navigate(`${BASE}/${saved.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      const line = e.details && typeof e.details === 'object' && 'line' in e.details && typeof e.details.line === 'number' ? e.details.line : null;
      const used = lines.filter((l) => l.itemId);
      const target = line !== null ? used[line - 1] : undefined;
      if (target) setLineProblems((p) => ({ ...p, [target.key]: e.message }));
      if (e.rule === 'transfer_same_warehouse') setProblems((p) => ({ ...p, toWarehouseId: e.message }));
      if (e.code === 'CONCURRENT_UPDATE') setFormError(new Error('Someone else changed this transfer order while you were editing. Reload it to see their changes, then make yours again.'));
      else setFormError(err);
    },
  });

  const submit = (then: Then) => {
    if (!check()) {
      setFormError(new Error('Some details need attention. They are marked below.'));
      return;
    }
    setFormError(null);
    save.mutate({ then });
  };

  const title = existing ? `Edit ${existing.transferNumber}` : 'New transfer order';
  const busy = save.isPending;
  const running = (then: Then) => busy && save.variables.then === then;
  const fromName = active.find((w) => w.id === fromWarehouseId)?.name;
  return (
    <PageContainer width="form">
      <PageHeader
        title={title}
        description="Move goods that track inventory from one warehouse to another. A transfer changes quantities per warehouse only and posts nothing to the ledger."
        breadcrumbs={[{ label: 'Transfer orders', to: BASE }, ...(existing ? [{ label: existing.transferNumber, to: `${BASE}/${existing.id}` }] : []), { label: existing ? 'Edit' : 'New' }]}
      />
      <UnsavedChangesGuard when={dirty && !done} />
      <form onSubmit={(e) => { e.preventDefault(); submit('none'); }} noValidate className="space-y-6">
        {formError !== null &&
          (isStockProblem(formError) ? (
            <StockProblemAlert error={formError} onDismiss={() => { setFormError(null); }} />
          ) : (
            <InlineAlert tone="danger" title="Not saved">{asApiError(formError).message}</InlineAlert>
          ))}
        {active.length < 2 && (
          <InlineAlert tone="info" title="A transfer needs two active warehouses">
            Add another warehouse under <Link to="/inventory/warehouses" className="font-medium text-accent hover:underline">Warehouses</Link> to move stock between them.
          </InlineAlert>
        )}
        <Card>
          <CardBody className="grid gap-x-6 gap-y-4 pt-6 md:grid-cols-2">
            <FormField label="Transfer order number" error={problems.number} hint="Leave empty to use the next number in the series (TO-…).">
              {(fp) => <Input {...fp} value={number} maxLength={40} autoComplete="off" className="font-mono" onChange={(e) => { change(setNumber)(e.target.value); }} />}
            </FormField>
            <FormField label="Transfer date" required error={problems.transferDate} hint="The day the goods leave the source warehouse.">
              {(fp) => <Input {...fp} type="date" value={transferDate} onChange={(e) => { change(setTransferDate)(e.target.value); }} />}
            </FormField>
            <FormField label="From warehouse" required error={problems.fromWarehouseId}>
              {(fp) => (
                <NativeSelect {...fp} value={fromWarehouseId} onChange={(e) => { change(setFrom)(e.target.value); }}>
                  <option value="">Select a warehouse</option>
                  {active.map((w) => <option key={w.id} value={w.id}>{warehouseLabel(w)}</option>)}
                </NativeSelect>
              )}
            </FormField>
            <FormField label="To warehouse" required error={problems.toWarehouseId}>
              {(fp) => (
                <NativeSelect {...fp} value={toWarehouseId} onChange={(e) => { change(setTo)(e.target.value); }}>
                  <option value="">Select a warehouse</option>
                  {active.map((w) => <option key={w.id} value={w.id} disabled={w.id === fromWarehouseId}>{warehouseLabel(w)}</option>)}
                </NativeSelect>
              )}
            </FormField>
            <FormField label="Reason" error={problems.reason} className="md:col-span-2" hint="Optional. For example: restock the Pune depot.">
              {(fp) => <Textarea {...fp} value={reason} rows={2} maxLength={500} onChange={(e) => { change(setReason)(e.target.value); }} />}
            </FormField>
          </CardBody>
        </Card>

        <section aria-labelledby="transfer-lines-heading">
          <div className="mb-3">
            <h2 id="transfer-lines-heading" className="text-base font-semibold text-foreground">Items to transfer</h2>
            <p className="text-xs text-muted-foreground">
              Only items that track inventory can be transferred. “Available” is today’s stock{fromName ? ` in ${fromName}` : ' in the source warehouse'}; the server checks the stock on the transfer date when the goods leave.
            </p>
          </div>
          {problems.lines && <InlineAlert tone="danger" className="mb-3">{problems.lines}</InlineAlert>}
          <Card>
            <Table caption="Items to transfer">
              <THead>
                <TR>
                  <TH className="w-10">#</TH>
                  <TH className="min-w-56">Item</TH>
                  <TH numeric>Available</TH>
                  <TH className="w-40">Quantity to transfer</TH>
                  <TH className="min-w-48">Description</TH>
                  <TH className="w-12"><span className="sr-only">Remove</span></TH>
                </TR>
              </THead>
              <TBody>
                {lines.map((l, i) => (
                  <LineRow
                    key={l.key}
                    line={l}
                    index={i}
                    fromWarehouseId={fromWarehouseId}
                    error={lineProblems[l.key]}
                    onChange={(patch) => { patchLine(l.key, patch); }}
                    onRemove={() => { removeLine(l.key); }}
                  />
                ))}
              </TBody>
            </Table>
            <CardBody className="border-t border-border pt-3">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                icon={<AddIcon />}
                disabled={lines.length >= MAX_LINES}
                onClick={() => { setLines((ls) => [...ls, emptyLine()]); setDirty(true); }}
              >
                Add another item
              </Button>
            </CardBody>
          </Card>
        </section>

        <FormActions>
          <Button type="submit" variant={canMove ? 'secondary' : 'primary'} loading={running('none')} disabled={busy}>
            {existing ? 'Save changes' : 'Save as draft'}
          </Button>
          {canMove && (
            <>
              <Button type="button" variant="primary" loading={running('initiate')} disabled={busy} onClick={() => { submit('initiate'); }}>
                Save and initiate
              </Button>
              <Button type="button" variant="secondary" loading={running('transfer')} disabled={busy} onClick={() => { submit('transfer'); }}>
                Save and transfer now
              </Button>
            </>
          )}
          <Button variant="outline" asChild>
            <Link to={existing ? `${BASE}/${existing.id}` : BASE}>Cancel</Link>
          </Button>
        </FormActions>
        {canMove && (
          <p className="text-xs text-muted-foreground">
            “Initiate” takes the goods out of the source warehouse (in transit) until you receive them; “Transfer now” moves them in one step on the transfer date.
          </p>
        )}
      </form>
    </PageContainer>
  );
}

function LineRow({ line, index, fromWarehouseId, error, onChange, onRemove }: { line: Line; index: number; fromWarehouseId: string; error: string | undefined; onChange: (patch: Partial<Line>) => void; onRemove: () => void }) {
  const n = String(index + 1);
  const errId = `transfer-line-${n}-error`;
  const stock = useQuery({ queryKey: stockKeys.item(line.itemId), queryFn: ({ signal }) => stockApi.item(line.itemId, signal), enabled: !!line.itemId });
  const available = stock.data && fromWarehouseId ? (stock.data.warehouses.find((w) => w.warehouseId === fromWarehouseId)?.quantity ?? '0') : null;
  const q = line.quantity.trim();
  const over = available !== null && QUANTITY.test(q) && dec(q).gt(dec(available));
  const unit = line.unit ?? stock.data?.unit ?? null;
  const describedBy = [error ? errId : null, over && !error ? `transfer-line-${n}-warn` : null].filter(Boolean).join(' ') || undefined;
  return (
    <TR>
      <TD className="text-muted-foreground">{n}</TD>
      <TD>
        <SearchableSelect
          aria-label={`Line ${n} item`}
          value={line.itemId || null}
          selectedLabel={line.itemLabel}
          placeholder="Select an item"
          queryKey={['items', 'select', 'tracked']}
          aria-invalid={error && !line.itemId ? true : undefined}
          aria-describedby={error ? errId : undefined}
          load={async (search, signal) => {
            const p = await unwrapPage(api.GET('/api/v1/items', { params: { query: { status: 'active', trackInventory: 'true', search: search || undefined, pageSize: 20 } }, signal }));
            return p.items.map((it) => ({ value: it.id, label: it.name, detail: [it.sku, it.stockOnHand !== null ? `${formatQuantity(it.stockOnHand)}${it.unit ? ` ${it.unit}` : ''} on hand` : null].filter(Boolean).join(' · ') || undefined }));
          }}
          onChange={(v, o) => { onChange({ itemId: v ?? '', itemLabel: o?.label, unit: null }); }}
        />
      </TD>
      <TD numeric>
        {!line.itemId ? (
          <span className="text-muted-foreground">—</span>
        ) : stock.isPending ? (
          <span className="text-muted-foreground">…</span>
        ) : stock.error ? (
          <span className="text-muted-foreground">Not available</span>
        ) : available === null ? (
          <span className="text-muted-foreground">Choose the source</span>
        ) : (
          <span className="tabular">{formatQuantity(available)}{unit ? ` ${unit}` : ''}</span>
        )}
      </TD>
      <TD>
        <Input
          aria-label={`Line ${n} quantity to transfer`}
          inputMode="decimal"
          autoComplete="off"
          className="tabular"
          value={line.quantity}
          placeholder="0"
          aria-invalid={error && line.itemId ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => { onChange({ quantity: e.target.value }); }}
        />
        {error && <p id={errId} className="mt-1 text-xs font-medium text-danger">{error}</p>}
        {over && !error && <p id={`transfer-line-${n}-warn`} className="mt-1 text-xs font-medium text-warning">More than is available today</p>}
      </TD>
      <TD>
        <Input aria-label={`Line ${n} description`} value={line.description} maxLength={500} autoComplete="off" onChange={(e) => { onChange({ description: e.target.value }); }} />
      </TD>
      <TD>
        <Button type="button" variant="ghost" size="icon" aria-label={`Remove line ${n}`} onClick={onRemove}>
          <DeleteIcon aria-hidden="true" />
        </Button>
      </TD>
    </TR>
  );
}
