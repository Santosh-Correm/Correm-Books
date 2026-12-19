import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, unwrap, unwrapPage } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { LinesEditor } from '@/components/common/document-lines';
import { Money } from '@/components/data-display/money';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { CustomerSelect, StateSelect, usePaymentTerms, useOrganisationSettings, VendorSelect } from '@/components/forms/entity-selects';
import { FormActions, FormField } from '@/components/forms/form-field';
import { SearchableSelect } from '@/components/forms/searchable-select';
import { applyServerErrors } from '@/components/forms/server-errors';
import { isStockProblem, stockProblemState } from '@/components/common/stock-problem';
import { DocWarehouseField } from '@/components/common/warehouses';
import { FOREIGN_STATE_CODE, gstTreatmentLabel, SUPPLIER_MAY_CHARGE_GST } from '@/components/party/types';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { todayIso } from '@/utils/dates';
import { dec } from '@/utils/money';
import { supplyTypeOf } from '@/utils/tax-preview';
import { docFormSchema, docToForm, emptyDocForm, type DocFormValues } from './doc-form-model';
import type { DocAction, DocConfig, DocFull } from './types';

interface PartyFacts {
  id: string;
  displayName: string;
  gstTreatment: string;
  gstin: string | null;
  state: string | null;
  paymentTermDays: number | null;
  balance: string;
  creditLimit: string | null;
  status: string;
}

async function loadParty(side: 'sale' | 'purchase', id: string, signal: AbortSignal): Promise<PartyFacts> {
  if (side === 'sale') {
    const c = await unwrap(api.GET('/api/v1/customers/{id}', { params: { path: { id } }, signal }));
    return { id: c.id, displayName: c.displayName, gstTreatment: c.gstTreatment, gstin: c.gstin, state: c.placeOfSupply, paymentTermDays: c.paymentTermDays, balance: c.receivable, creditLimit: c.creditLimit, status: c.status };
  }
  const v = await unwrap(api.GET('/api/v1/vendors/{id}', { params: { path: { id } }, signal }));
  return { id: v.id, displayName: v.displayName, gstTreatment: v.gstTreatment, gstin: v.gstin, state: v.sourceOfSupply, paymentTermDays: v.paymentTermDays, balance: v.payable, creditLimit: null, status: v.status };
}

/** Item and account names for the lines of a saved document (the lines only carry ids). */
async function loadLineLabels(d: DocFull, signal: AbortSignal) {
  const itemIds = [...new Set(d.lines.map((l) => l.itemId).filter((x): x is string => !!x))];
  const [items, accounts] = await Promise.all([
    Promise.all(itemIds.map((id) => unwrap(api.GET('/api/v1/items/{id}', { params: { path: { id } }, signal })).then((i) => [i.id, i.name] as const).catch(() => null))),
    unwrap(api.GET('/api/v1/accounts', { params: { query: {} }, signal })).catch(() => []),
  ]);
  return {
    items: new Map(items.filter((x): x is readonly [string, string] => !!x)),
    accounts: new Map(accounts.map((a) => [a.id, `${a.code} · ${a.name}`] as const)),
  };
}

type LoadedDoc = { doc: DocFull; labels: Awaited<ReturnType<typeof loadLineLabels>> };

/** Create or edit any sales / purchase document (Zoho's "New invoice" pattern). */
export function DocFormPage({ config }: { config: DocConfig }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  // "Clone": a new document that starts as a copy of another (configs that allow it).
  const cloneFrom = config.cloneable && !id ? params.get('cloneFrom') : null;
  const source = useQuery({
    queryKey: [config.kind, cloneFrom, 'clone'],
    queryFn: async ({ signal }): Promise<LoadedDoc> => {
      const d = await config.api.get(cloneFrom ?? '', signal);
      return { doc: d, labels: await loadLineLabels(d, signal) };
    },
    enabled: !!cloneFrom,
    gcTime: 0,
  });
  const existing = useQuery({
    queryKey: [config.kind, id, 'form'],
    queryFn: async ({ signal }) => {
      const d = await config.api.get(id ?? '', signal);
      return { doc: d, labels: await loadLineLabels(d, signal) };
    },
    enabled: !!id,
    gcTime: 0,
  });
  if (id && existing.isPending) return <PageLoader />;
  if (id && existing.error) return <PageContainer><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></PageContainer>;
  if (cloneFrom && source.isPending) return <PageLoader />;
  if (cloneFrom && source.error) return <PageContainer><ErrorState error={source.error} onRetry={() => void source.refetch()} /></PageContainer>;
  if (existing.data && !config.editable(existing.data.doc)) {
    return (
      <PageContainer width="form">
        <PageHeader title={`Edit ${existing.data.doc.number}`} breadcrumbs={[{ label: config.plural, to: config.basePath }, { label: existing.data.doc.number, to: `${config.basePath}/${existing.data.doc.id}` }]} />
        <InlineAlert tone="warning" title="This document can no longer be edited">
          Its status is “{existing.data.doc.status.replace(/_/g, ' ')}”. Use the actions on the document instead (for example void it and create a new one).
        </InlineAlert>
      </PageContainer>
    );
  }
  return <DocForm config={config} existing={existing.data} copyOf={cloneFrom ? source.data : undefined} />;
}

function DocForm({ config, existing, copyOf }: { config: DocConfig; existing: LoadedDoc | undefined; copyOf?: LoadedDoc | undefined }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useSession();
  const [params] = useSearchParams();
  const f = config.fields;
  const docTypeField = f.docType;
  const warehouseField = f.warehouse;
  const isSale = config.side === 'sale';
  const opts = { numberRequired: f.number === 'required', secondDateRequired: !!f.secondDate?.required };
  const presetParty = params.get(isSale ? 'customerId' : 'vendorId') ?? undefined;
  const presetLinked = params.get(f.linkedDoc === 'invoice' ? 'invoiceId' : 'billId') ?? '';
  // A copy keeps party, lines, prices and notes; it gets a new number, today's date and no links.
  const copied = (c: LoadedDoc): DocFormValues => {
    const v = docToForm(c.doc, opts, c.labels);
    return { ...v, number: '', date: todayIso(), secondDate: '', linkedDocId: '', linkedDocLabel: undefined, lines: v.lines.map((l) => ({ ...l, orderLineId: null })) };
  };
  const form = useForm<DocFormValues>({
    resolver: zodResolver(docFormSchema),
    defaultValues: existing
      ? docToForm(existing.doc, opts, existing.labels)
      : copyOf
        ? copied(copyOf)
        : { ...emptyDocForm({ ...opts, ...(presetParty ? { partyId: presetParty } : {}) }), linkedDocId: presetLinked },
    mode: 'onTouched',
  });
  const { register, control, handleSubmit, setValue, setError, getValues, formState } = form;
  const { errors, isDirty } = formState;
  const [formError, setFormError] = useState<string | null>(null);
  const [dueTouched, setDueTouched] = useState(!!existing);
  const [done, setDone] = useState(false);
  const org = useOrganisationSettings();
  const terms = usePaymentTerms();
  // A credit started from an invoice or bill (or a saved draft) has the document's id but not its number:
  // look the number up so the field shows it instead of a placeholder.
  const [linkedDocId, linkedDocLabel] = useWatch({ control, name: ['linkedDocId', 'linkedDocLabel'] });
  const linkedNumber = useQuery({
    queryKey: ['linked-doc-number', f.linkedDoc, linkedDocId],
    enabled: !!f.linkedDoc && !!linkedDocId && !linkedDocLabel,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) =>
      f.linkedDoc === 'invoice'
        ? (await unwrap(api.GET('/api/v1/invoices/{id}', { params: { path: { id: linkedDocId } }, signal }))).invoiceNumber
        : (await unwrap(api.GET('/api/v1/bills/{id}', { params: { path: { id: linkedDocId } }, signal }))).billNumber,
  });

  const [partyId, state, date, paymentTermDays, taxInclusive, reverseCharge] = useWatch({ control, name: ['partyId', 'state', 'date', 'paymentTermDays', 'taxInclusive', 'reverseCharge'] });
  const party = useQuery({ queryKey: ['party-facts', config.side, partyId], queryFn: ({ signal }) => loadParty(config.side, partyId, signal), enabled: !!partyId });

  // A newly chosen party brings its place/source of supply and payment terms (all editable).
  const appliedParty = useRef<string | null>((existing ?? copyOf)?.doc.partyId ?? null);
  useEffect(() => {
    const p = party.data;
    if (!p || p.id === appliedParty.current) return;
    appliedParty.current = p.id;
    setValue('partyLabel', p.displayName);
    if (p.state) setValue('state', p.state, { shouldDirty: true });
    if (f.paymentTerms) setValue('paymentTermDays', p.paymentTermDays === null ? '' : String(p.paymentTermDays), { shouldDirty: true });
  }, [party.data, f.paymentTerms, setValue]);

  // Due date follows the date and terms until the user sets it by hand.
  const orgDefaultDays = terms.data?.find((t) => t.id === org.data?.defaultPaymentTermId)?.days;
  const effectiveDays = paymentTermDays !== '' ? Number(paymentTermDays) : orgDefaultDays;
  useEffect(() => {
    if (!f.paymentTerms || dueTouched || !date || effectiveDays === undefined) return;
    setValue('secondDate', format(addDays(new Date(`${date}T00:00:00`), effectiveDays), 'yyyy-MM-dd'));
  }, [f.paymentTerms, dueTouched, date, effectiveDays, setValue]);

  const orgState = org.data?.stateCode ?? null;
  // Same rule as the backend: sales need a regular GST registration; a purchase carries GST only
  // from a supplier that may charge it, or under reverse charge.
  const gstBlocked = isSale
    ? org.data && (!org.data.gstRegistered || org.data.compositionScheme)
      ? org.data.compositionScheme
        ? 'your organisation is under the composition scheme, which cannot collect GST on sales.'
        : 'your organisation is not registered for GST (Settings → Organisation).'
      : null
    : party.data && !reverseCharge && !SUPPLIER_MAY_CHARGE_GST.has(party.data.gstTreatment)
      ? `the vendor is ${gstTreatmentLabel(party.data.gstTreatment).toLowerCase()} and cannot charge GST. Use reverse charge where it applies.`
      : null;
  // As the backend: exports, SEZ supplies and "other countries" are always inter-state.
  const foreignOrSez = state === FOREIGN_STATE_CODE || party.data?.gstTreatment === 'overseas' || (isSale && party.data?.gstTreatment === 'special_economic_zone');
  const supplyType = foreignOrSez ? 'inter_state' : supplyTypeOf(orgState, state || null);

  /** Rules the backend applies to the header, checked before sending so they land on the right field. */
  const headerProblems = (v: DocFormValues): [keyof DocFormValues, string][] => {
    const out: [keyof DocFormValues, string][] = [];
    if (isSale && !v.state && !orgState) out.push(['state', 'Choose the place of supply: the customer has none and your business state is not set in Settings.']);
    if (!isSale && !v.state) out.push(['state', 'Choose the source of supply (the state the goods or services come from).']);
    if (!isSale && v.reverseCharge && org.data && !org.data.gstRegistered) out.push(['reverseCharge', 'Reverse charge applies only to GST-registered businesses. Turn on GST registration in Settings first.']);
    if (!isSale && v.reverseCharge && v.taxInclusive) out.push(['taxInclusive', 'Reverse-charge documents are entered at the price before tax.']);
    if (f.docType && !v.docType) out.push(['docType', `Choose the ${f.docType.label.toLowerCase()}.`]);
    return out;
  };

  const save = useMutation({
    mutationFn: async ({ v, then }: { v: DocFormValues; then?: string }) => {
      // Rates hidden by the GST rule are not sent (the backend would refuse them).
      const body = gstBlocked ? { ...v, lines: v.lines.map((l) => ({ ...l, taxRateId: null })) } : v;
      const d = existing ? await config.api.update(existing.doc.id, existing.doc.version, body) : await config.api.create(body);
      if (!then) return { doc: d, followUp: undefined, followUpLabel: undefined, followUpError: undefined };
      const action = config.actions.find((a) => a.key === then);
      if (!action) return { doc: d, followUp: undefined, followUpLabel: undefined, followUpError: undefined };
      try {
        await action.run(d, {});
        return { doc: d, followUp: 'ok' as const, followUpLabel: action.label, followUpError: undefined };
      } catch (err) {
        return { doc: d, followUp: asApiError(err).message, followUpLabel: action.label, followUpError: err };
      }
    },
    onSuccess: ({ doc, followUp, followUpLabel, followUpError }) => {
      setDone(true);
      void qc.invalidateQueries({ queryKey: [config.kind] });
      void qc.invalidateQueries({ queryKey: ['party-transactions'] });
      if (followUp && followUp !== 'ok') notify.error(new Error(followUp), `${config.singular} saved as draft, but the next step failed`);
      else if (followUp === 'ok' && followUpLabel) notify.success(`${config.singular} saved · ${followUpLabel.toLowerCase()} done`, doc.number);
      else notify.success(existing ? `${config.singular} updated` : `${config.singular} saved`, doc.number);
      // A stock refusal (not enough stock, locked period) is explained in place on the detail page.
      void navigate(`${config.basePath}/${doc.id}`, { state: { ...AFTER_SAVE, ...(isStockProblem(followUpError) ? stockProblemState(followUpError) : {}) } });
    },
    onError: (err) => {
      const e = asApiError(err);
      const n = applyServerErrors(err, setError, config.fieldMap);
      if (e.code === 'CONCURRENT_UPDATE') setFormError('Someone else changed this document while you were editing. Reload it to see their changes.');
      else setFormError(n > 0 ? 'Some details need attention. They are marked below.' : e.message);
    },
  });

  const submit = (then?: string) =>
    handleSubmit(
      (v) => {
        const problems = headerProblems(v);
        if (problems.length > 0) {
          for (const [name, message] of problems) setError(name, { type: 'manual', message });
          setFormError('Some details need attention. They are marked below.');
          return;
        }
        setFormError(null);
        save.mutate({ v, ...(then ? { then } : {}) });
      },
      () => { setFormError('Some details need attention. They are marked below.'); },
    );
  // "Save and approve" style button: only when the follow-up action exists and the user may run it.
  const saveAnd = ((): { label: string; action: DocAction } | null => {
    const s = config.saveAnd;
    const action = s ? config.actions.find((x) => x.key === s.action) : undefined;
    return s && action && can(config.resource, action.permission) ? { label: s.label, action } : null;
  })();
  const canSaveAnd = saveAnd !== null;
  const title = existing ? `Edit ${existing.doc.number}` : `New ${config.singular.toLowerCase()}`;
  const PartySelect = isSale ? CustomerSelect : VendorSelect;
  const p = party.data;
  const overLimit = isSale && p?.creditLimit && dec(p.balance).gt(p.creditLimit);

  return (
    <PageContainer width="narrow">
      <PageHeader
        title={title}
        description={copyOf && !existing ? `Copy of ${copyOf.doc.number}: check the details, then save it as a new ${config.singular.toLowerCase()}.` : undefined}
        breadcrumbs={[{ label: config.plural, to: config.basePath }, ...(existing ? [{ label: existing.doc.number, to: `${config.basePath}/${existing.doc.id}` }] : []), { label: existing ? 'Edit' : 'New' }]}
      />
      <UnsavedChangesGuard when={isDirty && !done} />
      <form onSubmit={(e) => void submit()(e)} noValidate className="space-y-6">
        {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}
        <Card>
          <CardBody className="grid gap-x-6 gap-y-4 pt-6 md:grid-cols-2">
            <FormField label={isSale ? 'Customer' : 'Vendor'} required error={errors.partyId?.message} className="md:col-span-2">
              {(fp) => (
                <Controller
                  control={control}
                  name="partyId"
                  render={({ field }) => (
                    <PartySelect
                      {...fp}
                      value={field.value || null}
                      selectedLabel={getValues('partyLabel') ?? p?.displayName}
                      onChange={(v, o) => { field.onChange(v ?? ''); setValue('partyLabel', o?.label); setValue('linkedDocId', ''); }}
                    />
                  )}
                />
              )}
            </FormField>
            {p && (
              <div className="rounded-md bg-surface-muted px-4 py-3 text-sm text-foreground-secondary md:col-span-2">
                <span className="font-medium text-foreground">{gstTreatmentLabel(p.gstTreatment)}</span>
                {p.gstin && <> · GSTIN <span className="font-mono">{p.gstin}</span></>}
                {' · '}{isSale ? 'Receivable' : 'Payable'} <Money value={p.balance} />
                {isSale && p.creditLimit && <> · Credit limit <Money value={p.creditLimit} /></>}
                {overLimit && <p className="mt-1 font-medium text-danger">This customer is above their credit limit.</p>}
              </div>
            )}
            <FormField label={f.numberLabel} required={f.number === 'required'} error={errors.number?.message} hint={f.number === 'optional' ? 'Leave empty to use the next number in the series.' : undefined}>
              {(fp) => <Input {...fp} {...register('number')} autoComplete="off" />}
            </FormField>
            {f.reference && <FormField label={f.reference.label} error={errors.reference?.message}>{(fp) => <Input {...fp} {...register('reference')} autoComplete="off" />}</FormField>}
            <FormField label={f.dateLabel} required error={errors.date?.message}>{(fp) => <Input {...fp} {...register('date')} type="date" />}</FormField>
            {docTypeField && (
              <FormField label={docTypeField.label} required error={errors.docType?.message}>
                {(fp) => (
                  <NativeSelect {...fp} {...register('docType')}>
                    <option value="">Choose…</option>
                    {docTypeField.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </NativeSelect>
                )}
              </FormField>
            )}
            {warehouseField && (
              <Controller
                control={control}
                name="warehouseId"
                render={({ field }) => <DocWarehouseField label={warehouseField.label} hint={warehouseField.hint} value={field.value ?? ''} onChange={field.onChange} error={errors.warehouseId?.message} />}
              />
            )}
            {f.paymentTerms && (
              <FormField label="Payment terms" error={errors.paymentTermDays?.message}>
                {(fp) => (
                  <NativeSelect {...fp} {...register('paymentTermDays', { onChange: () => { setDueTouched(false); } })}>
                    <option value="">{orgDefaultDays !== undefined ? `Organisation default (${String(orgDefaultDays)} days)` : 'Organisation default'}</option>
                    {terms.data?.map((t) => <option key={t.id} value={String(t.days)}>{t.name}</option>)}
                    {paymentTermDays !== '' && !terms.data?.some((t) => String(t.days) === paymentTermDays) && <option value={paymentTermDays}>Net {paymentTermDays} days</option>}
                  </NativeSelect>
                )}
              </FormField>
            )}
            {f.secondDate && (
              <FormField label={f.secondDate.label} required={f.secondDate.required} error={errors.secondDate?.message} hint={f.secondDate.hint}>
                {(fp) => <Input {...fp} {...register('secondDate', { onChange: () => { setDueTouched(true); } })} type="date" min={date} />}
              </FormField>
            )}
            <FormField label={isSale ? 'Place of supply' : 'Source of supply'} error={errors.state?.message} hint={`${supplyType === 'intra_state' ? 'Intra-state: CGST + SGST' : 'Inter-state: IGST'}${orgState ? '' : ' (set your organisation’s state in Settings)'}`}>
              {(fp) => <Controller control={control} name="state" render={({ field }) => <StateSelect {...fp} value={field.value} onChange={(v) => { field.onChange(v ?? ''); }} />} />}
            </FormField>
            {f.linkedDoc && (
              <FormField label={f.linkedDoc === 'invoice' ? 'Against invoice' : 'Against bill'} hint="Optional. The original document this credit relates to.">
                {(fp) => (
                  <Controller
                    control={control}
                    name="linkedDocId"
                    render={({ field }) => (
                      <SearchableSelect
                        {...fp}
                        value={field.value || null}
                        selectedLabel={linkedDocLabel ?? linkedNumber.data ?? undefined}
                        disabled={!partyId}
                        clearable
                        placeholder={partyId ? 'Select…' : `Choose the ${isSale ? 'customer' : 'vendor'} first`}
                        queryKey={['linked-doc', f.linkedDoc, partyId]}
                        load={async (search, signal) => {
                          if (f.linkedDoc === 'invoice') {
                            const r = await unwrapPage(api.GET('/api/v1/invoices', { params: { query: { customerId: partyId, search: search || undefined, pageSize: 20 } }, signal }));
                            return r.items.filter((i) => i.status !== 'draft' && i.status !== 'void').map((i) => ({ value: i.id, label: i.invoiceNumber, detail: i.invoiceDate }));
                          }
                          const r = await unwrapPage(api.GET('/api/v1/bills', { params: { query: { vendorId: partyId, search: search || undefined, pageSize: 20 } }, signal }));
                          return r.items.filter((b) => b.status !== 'draft' && b.status !== 'void').map((b) => ({ value: b.id, label: b.billNumber, detail: b.billDate }));
                        }}
                        onChange={(v, o) => { field.onChange(v ?? ''); setValue('linkedDocLabel', o?.label); }}
                      />
                    )}
                  />
                )}
              </FormField>
            )}
            {f.reason && <FormField label="Reason" error={errors.reason?.message} className="md:col-span-2">{(fp) => <Input {...fp} {...register('reason')} placeholder="For example: goods returned, price correction" />}</FormField>}
            <div className="flex flex-wrap gap-6 md:col-span-2">
              <div>
                <label className="flex items-center gap-2 text-sm text-foreground">
                  <input type="checkbox" className="size-4 accent-[var(--accent)]" aria-invalid={errors.taxInclusive ? true : undefined} aria-describedby={errors.taxInclusive ? 'tax-inclusive-error' : undefined} {...register('taxInclusive')} /> Rates include GST
                </label>
                {errors.taxInclusive && <p id="tax-inclusive-error" className="mt-1 text-xs font-medium text-danger">{errors.taxInclusive.message}</p>}
              </div>
              {f.reverseCharge && (
                <div>
                  <label className="flex items-center gap-2 text-sm text-foreground">
                    <input type="checkbox" className="size-4 accent-[var(--accent)]" aria-invalid={errors.reverseCharge ? true : undefined} aria-describedby={errors.reverseCharge ? 'reverse-charge-error' : undefined} {...register('reverseCharge')} /> Reverse charge applies
                  </label>
                  {errors.reverseCharge && <p id="reverse-charge-error" className="mt-1 text-xs font-medium text-danger">{errors.reverseCharge.message}</p>}
                </div>
              )}
            </div>
            {reverseCharge && <InlineAlert tone="info" className="md:col-span-2">Under reverse charge you pay the GST to the government instead of to the vendor. CORREM BOOKS posts it accordingly when the bill is approved.</InlineAlert>}
          </CardBody>
        </Card>

        <section aria-labelledby="lines-heading">
          <h2 id="lines-heading" className="mb-3 text-base font-semibold text-foreground">Items</h2>
          <LinesEditor control={control} register={register} setValue={setValue} errors={errors} use={config.side} supplyType={supplyType} taxInclusive={taxInclusive} gstBlocked={gstBlocked} />
        </section>

        <Card>
          <CardHeader title="Notes" />
          <CardBody className="grid gap-4 md:grid-cols-2">
            <FormField label={isSale ? 'Customer notes' : 'Notes'} error={errors.notes?.message} hint={isSale ? 'Shown on the document.' : 'For your records.'}>{(fp) => <Textarea {...fp} {...register('notes')} rows={4} />}</FormField>
            {f.terms && <FormField label="Terms and conditions" error={errors.terms?.message} hint={org.data?.invoiceTerms ? 'Leave empty to use the organisation’s default terms.' : undefined}>{(fp) => <Textarea {...fp} {...register('terms')} rows={4} />}</FormField>}
          </CardBody>
        </Card>

        <FormActions>
          <Button type="submit" variant={canSaveAnd ? 'secondary' : 'primary'} loading={save.isPending && !save.variables.then}>
            {existing ? 'Save changes' : 'Save as draft'}
          </Button>
          {saveAnd && (
            <Button variant="primary" loading={save.isPending && !!save.variables.then} onClick={() => void submit(saveAnd.action.key)()}>
              {saveAnd.label}
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link to={existing ? `${config.basePath}/${existing.doc.id}` : config.basePath}>Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}
