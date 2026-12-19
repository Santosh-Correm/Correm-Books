import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, unwrapPage } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { isStockProblem, StockProblemAlert } from '@/components/common/stock-problem';
import { useAllWarehouses, warehouseLabel } from '@/components/common/warehouses';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { AccountSelect } from '@/components/forms/entity-selects';
import { FormActions, FormField } from '@/components/forms/form-field';
import { SearchableSelect } from '@/components/forms/searchable-select';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AddIcon, DeleteIcon } from '@/constants/icons';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { todayIso } from '@/utils/dates';
import { dec, formatMoney, formatQuantity } from '@/utils/money';
import { ADJUSTMENT_REASONS, adjustmentApi, stockApi, stockKeys, type Adjustment, type AdjustmentCreateBody } from '../stock-api';

const BASE = '/inventory/adjustments';
/** The backend's patterns (stock.schema): signed quantity (6 dp), signed money (2 dp), unit cost (6 dp). */
const SIGNED_QTY = /^-?(0|[1-9]\d{0,11})(\.\d{1,6})?$/;
const QTY = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/;
const SIGNED_MONEY = /^-?(0|[1-9]\d{0,14})(\.\d{1,2})?$/;
const MONEY = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;
const UNIT_COST = /^(0|[1-9]\d{0,13})(\.\d{1,6})?$/;
const NUMBER = /^[A-Za-z0-9/_-]{1,40}$/;
const MAX_LINES = 200;

type Mode = 'quantity' | 'value';

/** New / edit (drafts only) an inventory adjustment of quantity or value. */
export default function AdjustmentFormPage() {
  const { id } = useParams();
  const existing = useQuery({ queryKey: [...stockKeys.adjustment(id ?? ''), 'form'], queryFn: ({ signal }) => adjustmentApi.get(id ?? '', signal), enabled: !!id, gcTime: 0 });
  const warehouses = useAllWarehouses();
  if ((id && existing.isPending) || warehouses.isPending) return <PageLoader />;
  if (id && existing.error) return <PageContainer><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></PageContainer>;
  if (warehouses.error) return <PageContainer><ErrorState error={warehouses.error} onRetry={() => void warehouses.refetch()} /></PageContainer>;
  const a = existing.data;
  if (a && a.status !== 'draft') {
    return (
      <PageContainer width="form">
        <PageHeader title={`Edit ${a.adjustmentNumber}`} breadcrumbs={[{ label: 'Inventory adjustments', to: BASE }, { label: a.adjustmentNumber, to: `${BASE}/${a.id}` }]} />
        <InlineAlert tone="warning" title="This adjustment can no longer be edited">
          Only drafts can be changed. Its status is “{a.status}”: void it and record a new adjustment instead.
        </InlineAlert>
      </PageContainer>
    );
  }
  return <AdjustmentForm key={a ? `${a.id}-${String(a.version)}` : 'new'} existing={a} />;
}

interface Line {
  key: string;
  itemId: string;
  itemLabel?: string | undefined;
  unit: string | null;
  purchasePrice: string | null;
  /** Quantity mode: the user types either the new quantity on hand or the change; the other follows. */
  newQuantity: string;
  quantityAdjusted: string;
  unitCost: string;
  /** Value mode: the same for the value of the stock on hand. */
  newValue: string;
  valueAdjusted: string;
  description: string;
}

interface Problems {
  number?: string;
  date?: string;
  warehouse?: string;
  reason?: string;
  reference?: string;
  description?: string;
  lines?: string;
}

let seq = 0;
const newKey = () => `adj-line-${String(++seq)}`;
const emptyLine = (): Line => ({ key: newKey(), itemId: '', unit: null, purchasePrice: null, newQuantity: '', quantityAdjusted: '', unitCost: '', newValue: '', valueAdjusted: '', description: '' });
const plain = (v: string | null) => (v === null ? '' : dec(v).toString());

function AdjustmentForm({ existing }: { existing: Adjustment | undefined }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useSession();
  const reasonsId = useId();
  const canAdjust = can('items', 'approve');
  const warehouses = useAllWarehouses();
  const active = (warehouses.data ?? []).filter((w) => w.status === 'active');
  const primary = active.find((w) => w.isPrimary);

  const [mode, setMode] = useState<Mode>(existing?.mode ?? 'quantity');
  const [number, setNumber] = useState(existing?.adjustmentNumber ?? '');
  const [date, setDate] = useState(existing?.adjustmentDate ?? todayIso());
  const [warehouseId, setWarehouseId] = useState(existing?.warehouse.id ?? primary?.id ?? '');
  const [accountId, setAccountId] = useState<string | null>(existing?.account.id ?? null);
  const [accountLabel, setAccountLabel] = useState<string | undefined>(existing ? (existing.account.code ? `${existing.account.code} · ${existing.account.name}` : existing.account.name) : undefined);
  const [reason, setReason] = useState(existing?.reason ?? '');
  const [reference, setReference] = useState(existing?.reference ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [lines, setLines] = useState<Line[]>(
    existing
      ? existing.lines.map((l) => ({
          ...emptyLine(),
          itemId: l.item.id,
          itemLabel: l.item.name,
          unit: l.item.unit,
          quantityAdjusted: existing.mode === 'quantity' ? plain(l.quantityAdjusted) : '',
          unitCost: plain(l.unitCost),
          valueAdjusted: existing.mode === 'value' ? dec(l.valueAdjusted).toFixed(2) : '',
          description: l.description ?? '',
        }))
      : [emptyLine()],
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
  const switchMode = (m: Mode) => {
    if (m === mode) return;
    setMode(m);
    // The two kinds of adjustment use different figures: start the lines' figures afresh.
    setLines((ls) => ls.map((l) => ({ ...l, newQuantity: '', quantityAdjusted: '', unitCost: '', newValue: '', valueAdjusted: '' })));
    setLineProblems({});
    setDirty(true);
  };

  /** The backend's rules (adjustment prepare), checked before saving. */
  const check = (): boolean => {
    const p: Problems = {};
    if (number.trim() && !NUMBER.test(number.trim())) p.number = 'Letters, digits, "/", "_" and "-" only (at most 40)';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) p.date = 'Enter the date';
    if (!warehouseId) p.warehouse = 'Choose the warehouse';
    if (!reason.trim()) p.reason = 'Enter the reason for the adjustment';
    else if (reason.trim().length > 200) p.reason = 'At most 200 characters';
    if (reference.trim().length > 100) p.reference = 'At most 100 characters';
    if (description.trim().length > 2000) p.description = 'At most 2000 characters';
    const lp: Record<string, string> = {};
    const seen = new Set<string>();
    const used = lines.filter((l) => l.itemId || l.quantityAdjusted.trim() || l.valueAdjusted.trim() || l.description.trim());
    for (const l of used) {
      if (!l.itemId) lp[l.key] = 'Choose the item';
      else if (seen.has(l.itemId)) lp[l.key] = 'This item is already on another line';
      else if (mode === 'quantity') {
        const q = l.quantityAdjusted.trim();
        if (!q) lp[l.key] = 'Enter the new quantity on hand or the quantity adjusted';
        else if (!SIGNED_QTY.test(q)) lp[l.key] = 'Use a quantity with up to 6 decimals (negative to decrease)';
        else if (dec(q).isZero()) lp[l.key] = 'The quantity adjusted cannot be zero';
        else if (l.unitCost.trim() && !UNIT_COST.test(l.unitCost.trim())) lp[l.key] = 'Cost per unit: a number with up to 6 decimals';
        else if (dec(q).gt(0) && !l.unitCost.trim() && l.purchasePrice === null && !existing) lp[l.key] = 'Enter the cost per unit of the stock added';
      } else {
        const v = l.valueAdjusted.trim();
        if (!v) lp[l.key] = 'Enter the new value or the value adjusted';
        else if (!SIGNED_MONEY.test(v)) lp[l.key] = 'Use an amount with up to 2 decimals (negative to decrease)';
        else if (dec(v).isZero()) lp[l.key] = 'The value adjusted cannot be zero';
      }
      if (!lp[l.key] && l.description.trim().length > 500) lp[l.key] = 'Description: at most 500 characters';
      if (l.itemId) seen.add(l.itemId);
    }
    if (used.length === 0) p.lines = 'Add at least one item to adjust.';
    if (used.length > MAX_LINES) p.lines = `At most ${String(MAX_LINES)} lines.`;
    setProblems(p);
    setLineProblems(lp);
    return Object.keys(p).length === 0 && Object.keys(lp).length === 0;
  };

  const body = (): AdjustmentCreateBody => ({
    ...(number.trim() ? { adjustmentNumber: number.trim() } : {}),
    adjustmentDate: date,
    mode,
    warehouseId,
    ...(accountId ? { accountId } : {}),
    reason: reason.trim(),
    reference: reference.trim() || null,
    description: description.trim() || null,
    lines: lines
      .filter((l) => l.itemId)
      .map((l) =>
        mode === 'quantity'
          ? { itemId: l.itemId, quantityAdjusted: l.quantityAdjusted.trim(), unitCost: dec(l.quantityAdjusted.trim()).gt(0) && l.unitCost.trim() ? l.unitCost.trim() : null, description: l.description.trim() || null }
          : { itemId: l.itemId, valueAdjusted: dec(l.valueAdjusted.trim()).toFixed(2), description: l.description.trim() || null },
      ),
  });

  const save = useMutation({
    mutationFn: async ({ adjust }: { adjust: boolean }) => {
      const b = body();
      const saved = existing ? await adjustmentApi.update(existing.id, { ...b, version: existing.version }) : await adjustmentApi.create(b);
      if (!adjust) return { saved, followUp: null };
      try {
        return { saved: await adjustmentApi.adjust(saved.id, saved.version), followUp: null };
      } catch (err) {
        return { saved, followUp: asApiError(err) };
      }
    },
    onSuccess: ({ saved, followUp }, { adjust }) => {
      setDone(true);
      void qc.invalidateQueries({ queryKey: stockKeys.all });
      void qc.invalidateQueries({ queryKey: ['items'] });
      if (followUp) {
        notify.error(followUp, 'Adjustment saved as draft, but it could not be adjusted');
        void navigate(`${BASE}/${saved.id}`, { state: { ...AFTER_SAVE, followUp: { status: followUp.status, code: followUp.code, message: followUp.message, details: followUp.details } } });
        return;
      }
      notify.success(adjust ? 'Stock adjusted' : existing ? 'Adjustment updated' : 'Adjustment saved as draft', saved.adjustmentNumber);
      void navigate(`${BASE}/${saved.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      const line = e.details && typeof e.details === 'object' && 'line' in e.details && typeof e.details.line === 'number' ? e.details.line : null;
      const target = line !== null ? lines.filter((l) => l.itemId)[line - 1] : undefined;
      if (target) setLineProblems((p) => ({ ...p, [target.key]: e.message }));
      if (e.rule === 'account_not_allowed') setFormError(err);
      else if (e.code === 'CONCURRENT_UPDATE') setFormError(new Error('Someone else changed this adjustment while you were editing. Reload it to see their changes, then make yours again.'));
      else setFormError(err);
    },
  });

  const submit = (adjust: boolean) => {
    if (!check()) {
      setFormError(new Error('Some details need attention. They are marked below.'));
      return;
    }
    setFormError(null);
    save.mutate({ adjust });
  };

  const title = existing ? `Edit ${existing.adjustmentNumber}` : 'New inventory adjustment';
  const running = (adjust: boolean) => save.isPending && save.variables.adjust === adjust;
  const warehouseName = active.find((w) => w.id === warehouseId)?.name;
  return (
    <PageContainer>
      <PageHeader
        title={title}
        description="Correct the quantity of stock on hand (stock count, damage, loss) or its value (write-down). Adjusting posts the change between Inventory Asset and the account you choose."
        breadcrumbs={[{ label: 'Inventory adjustments', to: BASE }, ...(existing ? [{ label: existing.adjustmentNumber, to: `${BASE}/${existing.id}` }] : []), { label: existing ? 'Edit' : 'New' }]}
      />
      <UnsavedChangesGuard when={dirty && !done} />
      <form onSubmit={(e) => { e.preventDefault(); submit(false); }} noValidate className="space-y-6">
        {formError !== null &&
          (isStockProblem(formError) ? (
            <StockProblemAlert error={formError} onDismiss={() => { setFormError(null); }} />
          ) : (
            <InlineAlert tone="danger" title="Not saved">{asApiError(formError).message}</InlineAlert>
          ))}
        <Card>
          <CardBody className="space-y-5 pt-6">
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-foreground">Mode of adjustment</legend>
              <div className="flex flex-wrap items-center gap-6">
                {(['quantity', 'value'] as const).map((m) => (
                  <label key={m} className="flex items-center gap-2 text-sm text-foreground">
                    <input type="radio" name="adjustment-mode" value={m} checked={mode === m} onChange={() => { switchMode(m); }} className="size-4 accent-[var(--accent)]" />
                    {m === 'quantity' ? 'Quantity adjustment' : 'Value adjustment'}
                  </label>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">
                {mode === 'quantity'
                  ? 'Stock added is valued at the cost you enter (default: the item’s purchase price); stock removed leaves at first-in first-out cost.'
                  : 'Changes the value of the stock on hand without changing its quantity. The change is spread over all units on hand, in every warehouse.'}
              </p>
            </fieldset>
            <div className="grid gap-x-6 gap-y-4 md:grid-cols-2">
              <FormField label="Reference number" error={problems.number} hint="Leave empty to use the next number in the series (ADJ-…).">
                {(fp) => <Input {...fp} value={number} maxLength={40} autoComplete="off" className="font-mono" onChange={(e) => { change(setNumber)(e.target.value); }} />}
              </FormField>
              <FormField label="Date" required error={problems.date} hint="The stock changes on this date; a date in a locked period is refused.">
                {(fp) => <Input {...fp} type="date" value={date} onChange={(e) => { change(setDate)(e.target.value); }} />}
              </FormField>
              <FormField label="Warehouse" required error={problems.warehouse} hint={mode === 'value' ? 'Recorded with the adjustment; the value of the item changes across all warehouses.' : undefined}>
                {(fp) => (
                  <NativeSelect {...fp} value={warehouseId} onChange={(e) => { change(setWarehouseId)(e.target.value); }}>
                    <option value="">Select a warehouse</option>
                    {active.map((w) => <option key={w.id} value={w.id}>{warehouseLabel(w)}</option>)}
                  </NativeSelect>
                )}
              </FormField>
              <FormField label="Account" hint={can('accounting', 'view') ? 'The other side of the Inventory Asset posting. Leave empty to use Cost of Goods Sold.' : 'Choosing an account needs permission to view Accounting; Cost of Goods Sold is used.'}>
                {(fp) => (
                  <AccountSelect
                    {...fp}
                    types={['expense', 'income', 'equity']}
                    clearable
                    disabled={!can('accounting', 'view')}
                    placeholder="Cost of Goods Sold (default)"
                    value={accountId}
                    selectedLabel={accountLabel}
                    onChange={(v, o) => { change(setAccountId)(v); setAccountLabel(o?.label); }}
                  />
                )}
              </FormField>
              <FormField label="Reason" required error={problems.reason}>
                {(fp) => (
                  <>
                    <Input {...fp} value={reason} list={reasonsId} maxLength={200} autoComplete="off" placeholder="For example: Stocktaking result" onChange={(e) => { change(setReason)(e.target.value); }} />
                    <datalist id={reasonsId}>{ADJUSTMENT_REASONS.map((r) => <option key={r} value={r} />)}</datalist>
                  </>
                )}
              </FormField>
              <FormField label="Reference" error={problems.reference} hint="Optional, e.g. the stock count sheet number.">
                {(fp) => <Input {...fp} value={reference} maxLength={100} autoComplete="off" onChange={(e) => { change(setReference)(e.target.value); }} />}
              </FormField>
              <FormField label="Description" error={problems.description} className="md:col-span-2">
                {(fp) => <Textarea {...fp} value={description} rows={2} maxLength={2000} onChange={(e) => { change(setDescription)(e.target.value); }} />}
              </FormField>
            </div>
          </CardBody>
        </Card>

        <section aria-labelledby="adjustment-lines-heading">
          <div className="mb-3">
            <h2 id="adjustment-lines-heading" className="text-base font-semibold text-foreground">Items</h2>
            <p className="text-xs text-muted-foreground">
              Only items that track inventory can be adjusted.{' '}
              {mode === 'quantity'
                ? `Type the new quantity on hand${warehouseName ? ` in ${warehouseName}` : ''} or the quantity adjusted (negative to decrease); the other figure follows. “On hand” is today’s stock; the server checks the stock on the adjustment date.`
                : 'Type the new value of the item’s stock or the value adjusted (negative to decrease); the other figure follows. The amounts posted are worked out on the server.'}
            </p>
          </div>
          {problems.lines && <InlineAlert tone="danger" className="mb-3">{problems.lines}</InlineAlert>}
          <Card>
            <Table caption="Items to adjust">
              <THead>
                <TR>
                  <TH className="w-10">#</TH>
                  <TH className="min-w-56">Item</TH>
                  {mode === 'quantity' ? (
                    <>
                      <TH numeric>On hand</TH>
                      <TH className="w-36">New quantity on hand</TH>
                      <TH className="w-36">Quantity adjusted</TH>
                      <TH className="w-36">Cost per unit (₹)</TH>
                    </>
                  ) : (
                    <>
                      <TH numeric>Current value</TH>
                      <TH className="w-36">New value (₹)</TH>
                      <TH className="w-36">Value adjusted (₹)</TH>
                    </>
                  )}
                  <TH className="min-w-40">Description</TH>
                  <TH className="w-12"><span className="sr-only">Remove</span></TH>
                </TR>
              </THead>
              <TBody>
                {lines.map((l, i) => (
                  <LineRow key={l.key} line={l} index={i} mode={mode} warehouseId={warehouseId} error={lineProblems[l.key]} onChange={(patch) => { patchLine(l.key, patch); }} onRemove={() => { removeLine(l.key); }} />
                ))}
              </TBody>
            </Table>
            <CardBody className="border-t border-border pt-3">
              <Button type="button" variant="ghost" size="sm" icon={<AddIcon />} disabled={lines.length >= MAX_LINES} onClick={() => { setLines((ls) => [...ls, emptyLine()]); setDirty(true); }}>
                Add another item
              </Button>
            </CardBody>
          </Card>
        </section>

        {!canAdjust && (
          <Card>
            <CardHeader title="Approval" />
            <CardBody className="text-sm text-muted-foreground">Your role can save the adjustment as a draft. Someone who can approve items adjusts it, which changes the stock and posts it.</CardBody>
          </Card>
        )}

        <FormActions>
          <Button type="submit" variant={canAdjust ? 'secondary' : 'primary'} loading={running(false)} disabled={save.isPending}>
            {existing ? 'Save changes' : 'Save as draft'}
          </Button>
          {canAdjust && (
            <Button type="button" variant="primary" loading={running(true)} disabled={save.isPending} onClick={() => { submit(true); }}>
              Save and adjust
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link to={existing ? `${BASE}/${existing.id}` : BASE}>Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}

function LineRow({ line, index, mode, warehouseId, error, onChange, onRemove }: { line: Line; index: number; mode: Mode; warehouseId: string; error: string | undefined; onChange: (patch: Partial<Line>) => void; onRemove: () => void }) {
  const n = String(index + 1);
  const errId = `adjustment-line-${n}-error`;
  const stock = useQuery({ queryKey: stockKeys.item(line.itemId), queryFn: ({ signal }) => stockApi.item(line.itemId, signal), enabled: !!line.itemId });
  const onHand = stock.data && warehouseId ? (stock.data.warehouses.find((w) => w.warehouseId === warehouseId)?.quantity ?? '0') : null;
  const currentValue = stock.data?.totalValue ?? null;
  const unit = line.unit ?? stock.data?.unit ?? null;
  const invalid = error ? true : undefined;
  const describedBy = error ? errId : undefined;

  // The two figures follow each other: new = on hand + adjusted (strings and decimals only).
  const setNewQuantity = (v: string) => {
    const t = v.trim();
    onChange({ newQuantity: v, quantityAdjusted: onHand !== null && QTY.test(t) ? dec(t).minus(dec(onHand)).toString() : line.quantityAdjusted });
  };
  const setQuantityAdjusted = (v: string) => {
    const t = v.trim();
    onChange({ quantityAdjusted: v, newQuantity: onHand !== null && SIGNED_QTY.test(t) ? dec(onHand).plus(dec(t)).toString() : '' });
  };
  const setNewValue = (v: string) => {
    const t = v.trim();
    onChange({ newValue: v, valueAdjusted: currentValue !== null && MONEY.test(t) ? dec(t).minus(dec(currentValue)).toFixed(2) : line.valueAdjusted });
  };
  const setValueAdjusted = (v: string) => {
    const t = v.trim();
    onChange({ valueAdjusted: v, newValue: currentValue !== null && SIGNED_MONEY.test(t) ? dec(currentValue).plus(dec(t)).toFixed(2) : '' });
  };
  const increase = SIGNED_QTY.test(line.quantityAdjusted.trim()) && dec(line.quantityAdjusted.trim()).gt(0);
  const figure = (content: string | null) =>
    !line.itemId ? <span className="text-muted-foreground">—</span> : stock.isPending ? <span className="text-muted-foreground">…</span> : stock.error || content === null ? <span className="text-muted-foreground">Not available</span> : <span className="tabular">{content}</span>;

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
          aria-describedby={describedBy}
          load={async (search, signal) => {
            const p = await unwrapPage(api.GET('/api/v1/items', { params: { query: { status: 'active', trackInventory: 'true', search: search || undefined, pageSize: 20 } }, signal }));
            return p.items.map((it) => ({ value: it.id, label: it.name, detail: [it.sku, it.stockOnHand !== null ? `${formatQuantity(it.stockOnHand)}${it.unit ? ` ${it.unit}` : ''} on hand` : null].filter(Boolean).join(' · ') || undefined, item: it }));
          }}
          onChange={(v, o) => {
            const item = (o as { item?: { unit: string | null; purchasePrice: string | null } } | null)?.item;
            onChange({ itemId: v ?? '', itemLabel: o?.label, unit: item?.unit ?? null, purchasePrice: item?.purchasePrice ?? null, newQuantity: '', quantityAdjusted: '', newValue: '', valueAdjusted: '' });
          }}
        />
        {error && <p id={errId} className="mt-1 text-xs font-medium text-danger">{error}</p>}
      </TD>
      {mode === 'quantity' ? (
        <>
          <TD numeric>{figure(onHand === null ? null : `${formatQuantity(onHand)}${unit ? ` ${unit}` : ''}`)}</TD>
          <TD>
            <Input aria-label={`Line ${n} new quantity on hand`} inputMode="decimal" autoComplete="off" className="tabular" value={line.newQuantity} disabled={!line.itemId || onHand === null} aria-invalid={invalid} aria-describedby={describedBy} onChange={(e) => { setNewQuantity(e.target.value); }} />
          </TD>
          <TD>
            <Input aria-label={`Line ${n} quantity adjusted`} inputMode="decimal" autoComplete="off" className="tabular" value={line.quantityAdjusted} placeholder="0" disabled={!line.itemId} aria-invalid={invalid} aria-describedby={describedBy} onChange={(e) => { setQuantityAdjusted(e.target.value); }} />
          </TD>
          <TD>
            <Input
              aria-label={`Line ${n} cost per unit`}
              inputMode="decimal"
              autoComplete="off"
              className="tabular"
              value={line.unitCost}
              disabled={!line.itemId || !increase}
              placeholder={increase && line.purchasePrice !== null ? dec(line.purchasePrice).toString() : increase ? 'Required' : 'FIFO cost'}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              onChange={(e) => { onChange({ unitCost: e.target.value }); }}
            />
          </TD>
        </>
      ) : (
        <>
          <TD numeric>{figure(currentValue === null ? null : formatMoney(currentValue))}</TD>
          <TD>
            <Input aria-label={`Line ${n} new value`} inputMode="decimal" autoComplete="off" className="tabular" value={line.newValue} disabled={!line.itemId || currentValue === null} aria-invalid={invalid} aria-describedby={describedBy} onChange={(e) => { setNewValue(e.target.value); }} />
          </TD>
          <TD>
            <Input aria-label={`Line ${n} value adjusted`} inputMode="decimal" autoComplete="off" className="tabular" value={line.valueAdjusted} placeholder="0.00" disabled={!line.itemId} aria-invalid={invalid} aria-describedby={describedBy} onChange={(e) => { setValueAdjusted(e.target.value); }} />
          </TD>
        </>
      )}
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
