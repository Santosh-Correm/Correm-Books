import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, unwrap } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { LinesEditor } from '@/components/common/document-lines';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { CustomerSelect, StateSelect, useOrganisationSettings, usePaymentTerms } from '@/components/forms/entity-selects';
import { FormActions, FormField } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { FOREIGN_STATE_CODE, gstTreatmentLabel } from '@/components/party/types';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { todayIso } from '@/utils/dates';
import { supplyTypeOf } from '@/utils/tax-preview';
import {
  CUSTOM_FREQUENCY,
  describeFrequency,
  emptyRecurringForm,
  FREQUENCY_PRESETS,
  FREQUENCY_UNITS,
  frequencyOf,
  profileToForm,
  recurringFormSchema,
  toRecurringBody,
  type RecurringFormValues,
  type RecurringProfile,
} from '../recurring/recurring-model';

const BASE = '/sales/recurring-invoices';
/** Backend body field → form field, for server validation errors. */
const FIELD_MAP = {
  profileName: 'profileName', customerId: 'partyId', frequencyInterval: 'customInterval', startDate: 'startDate', endDate: 'endDate', paymentTermDays: 'paymentTermDays',
  orderNumber: 'orderNumber', placeOfSupply: 'state', taxInclusive: 'taxInclusive', notes: 'notes', terms: 'terms', lines: 'lines',
};

type Loaded = { profile: RecurringProfile; labels: { items: Map<string, string>; accounts: Map<string, string> } };

/** Item and account names for the lines of a saved profile (the lines only carry ids). */
async function loadProfile(id: string, signal: AbortSignal): Promise<Loaded> {
  const profile = await unwrap(api.GET('/api/v1/recurring-invoices/{id}', { params: { path: { id } }, signal }));
  const itemIds = [...new Set(profile.lines.map((l) => l.itemId).filter((x): x is string => !!x))];
  const [items, accounts] = await Promise.all([
    Promise.all(itemIds.map((i) => unwrap(api.GET('/api/v1/items/{id}', { params: { path: { id: i } }, signal })).then((it) => [it.id, it.name] as const).catch(() => null))),
    unwrap(api.GET('/api/v1/accounts', { params: { query: {} }, signal })).catch(() => []),
  ]);
  return {
    profile,
    labels: { items: new Map(items.filter((x): x is readonly [string, string] => !!x)), accounts: new Map(accounts.map((a) => [a.id, `${a.code} · ${a.name}`] as const)) },
  };
}

/** New / edit / clone a recurring invoice profile (Zoho's "New Recurring Invoice"). */
export default function RecurringInvoiceFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const cloneFrom = !id ? params.get('cloneFrom') : null;
  const sourceId = id ?? cloneFrom;
  const loaded = useQuery({ queryKey: ['recurring_invoice', sourceId, 'form'], queryFn: ({ signal }) => loadProfile(sourceId ?? '', signal), enabled: !!sourceId, gcTime: 0 });
  if (sourceId && loaded.isPending) return <PageLoader />;
  if (sourceId && loaded.error) return <PageContainer><ErrorState error={loaded.error} onRetry={() => void loaded.refetch()} /></PageContainer>;
  return <RecurringForm existing={id ? loaded.data : undefined} copyOf={cloneFrom ? loaded.data : undefined} presetCustomer={params.get('customerId') ?? undefined} />;
}

function RecurringForm({ existing, copyOf, presetCustomer }: { existing: Loaded | undefined; copyOf: Loaded | undefined; presetCustomer: string | undefined }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useSession();
  const canApprove = can('sales', 'approve');
  const org = useOrganisationSettings();
  const terms = usePaymentTerms();
  const today = todayIso();
  const form = useForm<RecurringFormValues>({
    resolver: zodResolver(recurringFormSchema),
    defaultValues: existing
      ? profileToForm(existing.profile, existing.labels)
      : copyOf
        ? profileToForm(copyOf.profile, copyOf.labels, { clone: true, today })
        : emptyRecurringForm(presetCustomer),
    mode: 'onTouched',
  });
  const { register, control, handleSubmit, setValue, setError, getValues, formState } = form;
  const { errors, isDirty } = formState;
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [partyId, state, taxInclusive, preset, neverExpires, customInterval, customUnit, createAs] = useWatch({
    control,
    name: ['partyId', 'state', 'taxInclusive', 'frequencyPreset', 'neverExpires', 'customInterval', 'customUnit', 'createAs'],
  });

  const party = useQuery({
    queryKey: ['party-facts', 'sale', partyId],
    queryFn: async ({ signal }) => {
      const c = await unwrap(api.GET('/api/v1/customers/{id}', { params: { path: { id: partyId } }, signal }));
      return { id: c.id, displayName: c.displayName, gstTreatment: c.gstTreatment, gstin: c.gstin, state: c.placeOfSupply, paymentTermDays: c.paymentTermDays };
    },
    enabled: !!partyId,
  });
  // A newly chosen customer brings its place of supply (editable).
  const appliedParty = useRef<string | null>((existing ?? copyOf)?.profile.customer.id ?? null);
  useEffect(() => {
    const p = party.data;
    if (!p || p.id === appliedParty.current) return;
    appliedParty.current = p.id;
    setValue('partyLabel', p.displayName);
    if (p.state) setValue('state', p.state, { shouldDirty: true });
  }, [party.data, setValue]);

  const orgState = org.data?.stateCode ?? null;
  const gstBlocked =
    org.data && (!org.data.gstRegistered || org.data.compositionScheme)
      ? org.data.compositionScheme
        ? 'your organisation is under the composition scheme, which cannot collect GST on sales.'
        : 'your organisation is not registered for GST (Settings → Organisation).'
      : null;
  const foreignOrSez = state === FOREIGN_STATE_CODE || party.data?.gstTreatment === 'overseas' || party.data?.gstTreatment === 'special_economic_zone';
  const supplyType = foreignOrSez ? 'inter_state' : supplyTypeOf(orgState, state || null);
  const startChanged = (v: RecurringFormValues) => !existing || v.startDate !== existing.profile.startDate;

  const save = useMutation({
    mutationFn: async (v: RecurringFormValues) => {
      const body = toRecurringBody(gstBlocked ? { ...v, lines: v.lines.map((l) => ({ ...l, taxRateId: null })) } : v);
      return existing
        ? unwrap(api.PUT('/api/v1/recurring-invoices/{id}', { params: { path: { id: existing.profile.id } }, body: { ...body, version: existing.profile.version } }))
        : unwrap(api.POST('/api/v1/recurring-invoices', { body }));
    },
    onSuccess: (p) => {
      setDone(true);
      void qc.invalidateQueries({ queryKey: ['recurring_invoice'] });
      void qc.invalidateQueries({ queryKey: ['invoice'] });
      const made = !existing ? p.runs[0]?.invoice : undefined;
      if (made) notify.success('Recurring invoice saved', `Invoice ${made.invoiceNumber} was created for today (${made.status === 'approved' ? 'approved' : 'draft'}).`);
      else notify.success(existing ? 'Recurring invoice updated' : 'Recurring invoice saved', p.profileName);
      void navigate(`${BASE}/${p.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      const n = applyServerErrors(err, setError, FIELD_MAP);
      if (e.code === 'CONCURRENT_UPDATE') setFormError('Someone else changed this profile while you were editing (or an invoice was just created from it). Reload it to see the changes.');
      else setFormError(n > 0 ? 'Some details need attention. They are marked below.' : e.message);
    },
  });

  const submit = handleSubmit(
    (v) => {
      const problems: [keyof RecurringFormValues, string][] = [];
      if (startChanged(v) && v.startDate < today) problems.push(['startDate', existing ? 'The start date can only move to today or a later date.' : 'The start date must be today or later.']);
      if (!v.state && !orgState) problems.push(['state', 'Choose the place of supply: the customer has none and your business state is not set in Settings.']);
      if (v.createAs === 'approved' && !canApprove) problems.push(['createAs', 'Only people who may approve invoices can choose this.']);
      if (problems.length > 0) {
        for (const [name, message] of problems) setError(name, { type: 'manual', message });
        setFormError('Some details need attention. They are marked below.');
        return;
      }
      setFormError(null);
      save.mutate(v);
    },
    () => { setFormError('Some details need attention. They are marked below.'); },
  );

  const title = existing ? `Edit ${existing.profile.profileName}` : 'New recurring invoice';
  const freq = frequencyOf({ frequencyPreset: preset, customInterval: /^\d{1,2}$/.test(customInterval) && customInterval !== '0' ? customInterval : '1', customUnit });
  const p = party.data;
  return (
    <PageContainer width="narrow">
      <PageHeader
        title={title}
        description={copyOf ? `Copy of ${copyOf.profile.profileName}: give it its own name and check the schedule before saving.` : 'Invoices are created on each date of the schedule, from the lines below.'}
        breadcrumbs={[{ label: 'Recurring invoices', to: BASE }, ...(existing ? [{ label: existing.profile.profileName, to: `${BASE}/${existing.profile.id}` }] : []), { label: existing ? 'Edit' : 'New' }]}
      />
      <UnsavedChangesGuard when={isDirty && !done} />
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-6">
        {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}
        <Card>
          <CardBody className="grid gap-x-6 gap-y-4 pt-6 md:grid-cols-2">
            <FormField label="Profile name" required error={errors.profileName?.message} hint="For your reference; unique in your organisation." className="md:col-span-2">
              {(fp) => <Input {...fp} {...register('profileName')} autoComplete="off" maxLength={100} />}
            </FormField>
            <FormField label="Customer" required error={errors.partyId?.message} className="md:col-span-2">
              {(fp) => (
                <Controller
                  control={control}
                  name="partyId"
                  render={({ field }) => (
                    <CustomerSelect {...fp} value={field.value || null} selectedLabel={getValues('partyLabel') ?? p?.displayName} onChange={(v, o) => { field.onChange(v ?? ''); setValue('partyLabel', o?.label); }} />
                  )}
                />
              )}
            </FormField>
            {p && (
              <div className="rounded-md bg-surface-muted px-4 py-3 text-sm text-foreground-secondary md:col-span-2">
                <span className="font-medium text-foreground">{gstTreatmentLabel(p.gstTreatment)}</span>
                {p.gstin && <> · GSTIN <span className="font-mono">{p.gstin}</span></>}
                {' · '}Payment terms {p.paymentTermDays === null ? 'organisation default' : `${String(p.paymentTermDays)} days`}
              </div>
            )}

            <FormField label="Repeat every" required error={errors.frequencyPreset?.message} hint={preset === CUSTOM_FREQUENCY ? undefined : describeFrequency(freq.unit, freq.interval)}>
              {(fp) => (
                <NativeSelect {...fp} {...register('frequencyPreset')}>
                  {FREQUENCY_PRESETS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                  <option value={CUSTOM_FREQUENCY}>Custom</option>
                </NativeSelect>
              )}
            </FormField>
            {preset === CUSTOM_FREQUENCY ? (
              <fieldset className="grid grid-cols-2 gap-3">
                <legend className="sr-only">Custom frequency</legend>
                <FormField label="Every" required error={errors.customInterval?.message}>
                  {(fp) => <Input {...fp} {...register('customInterval')} type="number" inputMode="numeric" min={1} max={99} step={1} />}
                </FormField>
                <FormField label="Unit" required error={errors.customUnit?.message} hint={describeFrequency(freq.unit, freq.interval)}>
                  {(fp) => (
                    <NativeSelect {...fp} {...register('customUnit')}>
                      {FREQUENCY_UNITS.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
                    </NativeSelect>
                  )}
                </FormField>
              </fieldset>
            ) : <div className="hidden md:block" />}

            <FormField label="Start date" required error={errors.startDate?.message} hint={existing ? 'Moving it re-plans the next invoice.' : 'The first invoice is dated on this day. If it is today, it is created as soon as you save.'}>
              {(fp) => <Input {...fp} {...register('startDate')} type="date" min={existing ? undefined : today} />}
            </FormField>
            <div className="flex flex-col gap-2">
              <FormField label="End date" required={!neverExpires} error={errors.endDate?.message}>
                {(fp) => <Input {...fp} {...register('endDate')} type="date" disabled={neverExpires} />}
              </FormField>
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input type="checkbox" className="size-4 accent-[var(--accent)]" {...register('neverExpires', { onChange: (e: { target: { checked: boolean } }) => { if (e.target.checked) setValue('endDate', ''); } })} /> Never expires
              </label>
            </div>

            <FormField label="Payment terms" error={errors.paymentTermDays?.message} hint="Each invoice’s due date is its date plus these days.">
              {(fp) => (
                <NativeSelect {...fp} {...register('paymentTermDays')}>
                  <option value="">Customer’s default terms</option>
                  {terms.data?.map((t) => <option key={t.id} value={String(t.days)}>{t.name}</option>)}
                  {getValues('paymentTermDays') !== '' && !terms.data?.some((t) => String(t.days) === getValues('paymentTermDays')) && <option value={getValues('paymentTermDays')}>Net {getValues('paymentTermDays')} days</option>}
                </NativeSelect>
              )}
            </FormField>
            <FormField label="Order number" error={errors.orderNumber?.message} hint="Printed on every invoice (e.g. the agreement or PO number).">
              {(fp) => <Input {...fp} {...register('orderNumber')} autoComplete="off" />}
            </FormField>

            <fieldset className="md:col-span-2" aria-describedby={errors.createAs ? 'create-as-error' : undefined}>
              <legend className="mb-2 text-sm font-medium text-foreground">Create invoices as</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex cursor-pointer gap-3 rounded-md border border-border p-3 has-[:checked]:border-accent">
                  <input type="radio" value="draft" className="mt-0.5 size-4 accent-[var(--accent)]" {...register('createAs')} />
                  <span className="text-sm">
                    <span className="block font-medium text-foreground">Draft</span>
                    <span className="block text-muted-foreground">Review each invoice, then approve and send it yourself. Nothing is posted until you approve.</span>
                  </span>
                </label>
                <label className={`flex gap-3 rounded-md border border-border p-3 has-[:checked]:border-accent ${canApprove ? 'cursor-pointer' : 'opacity-60'}`}>
                  <input type="radio" value="approved" disabled={!canApprove && createAs !== 'approved'} className="mt-0.5 size-4 accent-[var(--accent)]" {...register('createAs')} />
                  <span className="text-sm">
                    <span className="block font-medium text-foreground">Approved</span>
                    <span className="block text-muted-foreground">
                      Each invoice is approved and posted to the books as soon as it is created. If approval fails (for example a credit limit) it stays a draft and the profile tells you why.
                      {!canApprove && ' Needs permission to approve invoices.'}
                    </span>
                  </span>
                </label>
              </div>
              {errors.createAs && <p id="create-as-error" className="mt-1 text-xs font-medium text-danger">{errors.createAs.message}</p>}
            </fieldset>

            <FormField label="Place of supply" error={errors.state?.message} hint={`${supplyType === 'intra_state' ? 'Intra-state: CGST + SGST' : 'Inter-state: IGST'}${orgState ? '' : ' (set your organisation’s state in Settings)'}`}>
              {(fp) => <Controller control={control} name="state" render={({ field }) => <StateSelect {...fp} value={field.value} onChange={(v) => { field.onChange(v ?? ''); }} />} />}
            </FormField>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm text-foreground">
                <input type="checkbox" className="size-4 accent-[var(--accent)]" {...register('taxInclusive')} /> Rates include GST
              </label>
            </div>
          </CardBody>
        </Card>

        <section aria-labelledby="lines-heading">
          <h2 id="lines-heading" className="mb-3 text-base font-semibold text-foreground">Items</h2>
          <LinesEditor control={control} register={register} setValue={setValue} errors={errors} use="sale" supplyType={supplyType} taxInclusive={taxInclusive} gstBlocked={gstBlocked} />
          <p className="mt-2 text-xs text-muted-foreground">Amounts are recalculated on the server for every invoice it creates.</p>
        </section>

        <Card>
          <CardHeader title="Notes" />
          <CardBody className="grid gap-4 md:grid-cols-2">
            <FormField label="Customer notes" error={errors.notes?.message} hint="Printed on every invoice.">{(fp) => <Textarea {...fp} {...register('notes')} rows={4} />}</FormField>
            <FormField label="Terms and conditions" error={errors.terms?.message} hint={org.data?.invoiceTerms ? 'Leave empty to use the organisation’s default terms.' : undefined}>{(fp) => <Textarea {...fp} {...register('terms')} rows={4} />}</FormField>
          </CardBody>
        </Card>

        <FormActions>
          <Button type="submit" variant="primary" loading={save.isPending}>{existing ? 'Save changes' : 'Save'}</Button>
          <Button variant="outline" asChild>
            <Link to={existing ? `${BASE}/${existing.profile.id}` : BASE}>Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}
