import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Controller, useFieldArray, useForm, useWatch, type Control, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { asApiError } from '@/api/errors';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { StateSelect, useGstinCheck, usePaymentTerms } from '@/components/forms/entity-selects';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { listErrorMessage } from '@/components/forms/list-error';
import { applyServerErrors } from '@/components/forms/server-errors';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AddIcon, DeleteIcon } from '@/constants/icons';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { emptyPartyForm, formToBody, GSTIN_FORMAT, partyFormSchema, partyToForm, SERVER_FIELD_MAP, type PartyFormValues } from './party-form-model';
import { FOREIGN_STATE_CODE, GST_TREATMENTS, NO_GSTIN, type Party, type PartyConfig } from './types';

const SALUTATIONS = ['', 'Mr.', 'Mrs.', 'Ms.', 'Miss', 'Dr.'];

/** Fields above the tabs (always visible), then each tab's fields, in tab order. */
const MAIN_FIELDS = ['displayName', 'firstName', 'lastName', 'companyName', 'email', 'phone', 'mobile', 'website'];
const TAB_FIELDS = {
  gst: ['gstTreatment', 'gstin', 'state', 'pan', 'paymentTermDays', 'creditLimit', 'openingBalance', 'openingBalanceDate'],
  address: ['billing', 'shipping'],
  contacts: ['contacts'],
  bank: ['bankAccounts'],
  notes: ['notes'],
} as const;
type PartyTab = keyof typeof TAB_FIELDS;

/** The tab to open so the first problem is in view; null when one is above the tabs. */
function tabWithIssue(fields: readonly string[]): PartyTab | null {
  if (fields.some((f) => MAIN_FIELDS.includes(f))) return null;
  for (const tab of Object.keys(TAB_FIELDS) as PartyTab[]) {
    if (TAB_FIELDS[tab].some((f) => fields.includes(f))) return tab;
  }
  return null;
}

/** Create or edit a customer / vendor, with the backend's GST rules checked as you type. */
export function PartyFormPage({ config }: { config: PartyConfig }) {
  const { id } = useParams();
  const existing = useQuery({ queryKey: [config.resource, id], queryFn: ({ signal }) => config.api.get(id ?? '', signal), enabled: !!id });
  if (id && existing.isPending) return <PageLoader />;
  if (id && existing.error) return <PageContainer><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></PageContainer>;
  return <PartyForm config={config} existing={existing.data} />;
}

function PartyForm({ config, existing }: { config: PartyConfig; existing: Party | undefined }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isCustomer = config.kind === 'customer';
  const form = useForm<PartyFormValues>({ resolver: zodResolver(partyFormSchema), defaultValues: existing ? partyToForm(existing) : emptyPartyForm(), mode: 'onTouched' });
  const { register, control, handleSubmit, setValue, setError, getValues, formState } = form;
  const { errors, isDirty } = formState;
  const [formError, setFormError] = useState<string | null>(null);
  const [tab, setTab] = useState<string>('gst');
  const tabIssues = {
    gst: TAB_FIELDS.gst.filter((k) => k in errors).length,
    address: TAB_FIELDS.address.filter((k) => k in errors).length,
    contacts: errors.contacts ? 1 : 0,
    bank: errors.bankAccounts ? 1 : 0,
    notes: errors.notes ? 1 : 0,
  };
  const showIssues = (fields: readonly string[]) => {
    const t = tabWithIssue(fields);
    if (t) setTab(t);
  };
  const terms = usePaymentTerms();

  const [gstTreatment, gstin, displayName, email, firstName, lastName, companyName, salutation, customerType] = useWatch({
    control,
    name: ['gstTreatment', 'gstin', 'displayName', 'email', 'firstName', 'lastName', 'companyName', 'salutation', 'customerType'],
  });

  // Suggested display names, as Zoho does: company, "Salutation First Last", "Last, First".
  const nameSuggestions = Array.from(
    new Set([companyName, [salutation, firstName, lastName].filter(Boolean).join(' '), [firstName, lastName].filter(Boolean).join(' '), lastName && firstName ? `${lastName}, ${firstName}` : ''].map((s) => s.trim()).filter(Boolean)),
  );

  // Fill the state from a GSTIN, and "Other countries" for overseas parties.
  const gstinUpper = gstin.trim().toUpperCase();
  const check = useGstinCheck(GSTIN_FORMAT.test(gstinUpper) ? gstinUpper : '');
  useEffect(() => {
    if (gstTreatment === 'overseas' && getValues('state') !== FOREIGN_STATE_CODE) setValue('state', FOREIGN_STATE_CODE, { shouldDirty: true });
    if (NO_GSTIN.has(gstTreatment) && getValues('gstin')) setValue('gstin', '', { shouldDirty: true, shouldValidate: true });
  }, [gstTreatment, getValues, setValue]);
  useEffect(() => {
    if (!check.data?.valid) return;
    if (!getValues('state') && gstTreatment !== 'special_economic_zone' && check.data.stateCode) setValue('state', check.data.stateCode, { shouldDirty: true, shouldValidate: true });
    if (!getValues('pan') && check.data.pan) setValue('pan', check.data.pan, { shouldDirty: true, shouldValidate: true });
  }, [check.data, gstTreatment, getValues, setValue]);

  // Possible duplicates (never blocks saving: two parties may share a name).
  const dupQuery = useDebouncedValue({ displayName: displayName.trim(), gstin: GSTIN_FORMAT.test(gstinUpper) ? gstinUpper : '', email: email.trim() }, 500);
  const duplicates = useQuery({
    queryKey: [config.resource, 'duplicates', dupQuery, existing?.id],
    queryFn: ({ signal }) =>
      config.api.duplicates(
        { ...(dupQuery.displayName ? { displayName: dupQuery.displayName } : {}), ...(dupQuery.gstin ? { gstin: dupQuery.gstin } : {}), ...(dupQuery.email ? { email: dupQuery.email } : {}), ...(existing ? { excludeId: existing.id } : {}) },
        signal,
      ),
    enabled: !!(dupQuery.displayName || dupQuery.gstin || dupQuery.email),
  });

  const save = useMutation({
    mutationFn: (v: PartyFormValues) => {
      const body = formToBody(v, config.kind, existing);
      return existing ? config.api.update(existing.id, existing.version, body) : config.api.create(body);
    },
    onSuccess: (p) => {
      notify.success(existing ? `${config.singular} updated` : `${config.singular} created`, p.displayName);
      qc.setQueryData([config.resource, p.id], p);
      void qc.invalidateQueries({ queryKey: [config.resource, 'list'] });
      void navigate(`${config.basePath}/${p.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      // Note which fields the backend refused, so a problem on a hidden tab is brought into view.
      const refused: string[] = [];
      const attached = applyServerErrors<PartyFormValues>(err, (name, error, opts) => { refused.push(name.split('.')[0] ?? ''); setError(name, error, opts); }, SERVER_FIELD_MAP);
      if (e.code === 'CONCURRENT_UPDATE') setFormError(`Someone else changed this ${config.singular.toLowerCase()} while you were editing. Reload it to see their changes, then make yours again.`);
      else if (attached === 0) setFormError(e.message);
      else { setFormError('Some details need attention. They are marked below.'); showIssues(refused); }
    },
  });

  const onSubmit = handleSubmit(
    (v) => { setFormError(null); save.mutate(v); },
    (errs) => {
      setFormError('Some details need attention. They are marked below.');
      showIssues(Object.keys(errs));
    },
  );
  const title = existing ? `Edit ${existing.displayName}` : `New ${config.singular.toLowerCase()}`;
  const otherDups = duplicates.data ?? [];

  return (
    <PageContainer width="form">
      <PageHeader title={title} breadcrumbs={[{ label: config.plural, to: config.basePath }, ...(existing ? [{ label: existing.displayName, to: `${config.basePath}/${existing.id}` }] : []), { label: existing ? 'Edit' : 'New' }]} />
      <UnsavedChangesGuard when={isDirty} />
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-6">
        {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}
        <Card>
          <CardBody className="space-y-6 pt-6">
            {isCustomer && (
              <fieldset className="flex flex-wrap items-center gap-6">
                <legend className="mb-2 text-sm font-medium text-foreground">Customer type</legend>
                {(['business', 'individual'] as const).map((t) => (
                  <label key={t} className="flex items-center gap-2 text-sm text-foreground">
                    <input type="radio" value={t} {...register('customerType')} checked={customerType === t} className="size-4 accent-[var(--accent)]" />
                    {t === 'business' ? 'Business' : 'Individual'}
                  </label>
                ))}
              </fieldset>
            )}
            <FormSection title="Primary contact">
              <div className="grid grid-cols-[7rem_1fr_1fr] gap-3 sm:col-span-2">
                <FormField label="Salutation">{(f) => <NativeSelect {...f} {...register('salutation')}>{SALUTATIONS.map((s) => <option key={s} value={s}>{s || '—'}</option>)}</NativeSelect>}</FormField>
                <FormField label="First name" error={errors.firstName?.message}>{(f) => <Input {...f} {...register('firstName')} autoComplete="off" />}</FormField>
                <FormField label="Last name" error={errors.lastName?.message}>{(f) => <Input {...f} {...register('lastName')} autoComplete="off" />}</FormField>
              </div>
              <FormField label="Company name" error={errors.companyName?.message}>{(f) => <Input {...f} {...register('companyName')} autoComplete="off" />}</FormField>
              <FormField label="Display name" required error={errors.displayName?.message} hint={`Shown on transactions and in the ${config.plural.toLowerCase()} list.`}>
                {(f) => (
                  <>
                    <Input {...f} {...register('displayName')} list="display-name-suggestions" autoComplete="off" />
                    <datalist id="display-name-suggestions">{nameSuggestions.map((n) => <option key={n} value={n} />)}</datalist>
                  </>
                )}
              </FormField>
              <FormField label="Email" error={errors.email?.message}>{(f) => <Input {...f} {...register('email')} type="email" autoComplete="off" />}</FormField>
              <FormField label="Work phone" error={errors.phone?.message}>{(f) => <Input {...f} {...register('phone')} type="tel" autoComplete="off" />}</FormField>
              <FormField label="Mobile" error={errors.mobile?.message}>{(f) => <Input {...f} {...register('mobile')} type="tel" autoComplete="off" />}</FormField>
              <FormField label="Website" error={errors.website?.message}>{(f) => <Input {...f} {...register('website')} type="url" placeholder="https://" autoComplete="off" />}</FormField>
            </FormSection>
            {otherDups.length > 0 && (
              <InlineAlert tone="warning" title={`Possible duplicate ${config.singular.toLowerCase()}`}>
                {otherDups.slice(0, 3).map((d, i) => (
                  <span key={d.id}>
                    {i > 0 && ', '}
                    <Link to={`${config.basePath}/${d.id}`} className="font-medium underline" target="_blank" rel="noopener">{d.displayName}</Link>
                    {d.gstin ? ` (${d.gstin})` : ''}
                    {d.status === 'inactive' ? ' – inactive' : ''}
                  </span>
                ))}
                {' '}has similar details. You can still save.
              </InlineAlert>
            )}
          </CardBody>
        </Card>

        <Tabs value={tab} onValueChange={setTab}>
          <TabsList label={`${config.singular} details`}>
            <TabsTrigger value="gst" issues={tabIssues.gst}>GST and terms</TabsTrigger>
            <TabsTrigger value="address" issues={tabIssues.address}>Address</TabsTrigger>
            <TabsTrigger value="contacts" issues={tabIssues.contacts}>Contact persons</TabsTrigger>
            {!isCustomer && <TabsTrigger value="bank" issues={tabIssues.bank}>Bank details</TabsTrigger>}
            <TabsTrigger value="notes" issues={tabIssues.notes}>Remarks</TabsTrigger>
          </TabsList>
          <Card className="mt-4">
            <CardBody className="pt-6">
              <TabsContent value="gst" keepMounted>
                <FormSection title="GST and terms">
                  <FormField label="GST treatment" required error={errors.gstTreatment?.message}>
                    {(f) => (
                      <NativeSelect {...f} {...register('gstTreatment')}>
                        <option value="">Select a GST treatment</option>
                        {GST_TREATMENTS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </NativeSelect>
                    )}
                  </FormField>
                  <FormField
                    label="GSTIN"
                    required={!!gstTreatment && !NO_GSTIN.has(gstTreatment)}
                    error={errors.gstin?.message ?? (check.data && !check.data.valid ? (check.data.message ?? 'This GSTIN is not valid') : undefined)}
                    hint={check.data?.valid ? `Format checked offline · ${check.data.stateName ?? ''}. Not verified with the GST Network.` : '15 characters, e.g. 27AAPFU0939F1ZV'}
                  >
                    {(f) => <Input {...f} {...register('gstin')} disabled={NO_GSTIN.has(gstTreatment)} maxLength={15} className="font-mono uppercase" autoComplete="off" />}
                  </FormField>
                  <FormField label={config.stateLabel} error={errors.state?.message} hint={isCustomer ? 'Decides CGST + SGST or IGST on invoices.' : 'Where the supplier ships from; decides the GST split on bills.'}>
                    {(f) => <Controller control={control} name="state" render={({ field }) => <StateSelect {...f} value={field.value} onChange={(v) => { field.onChange(v ?? ''); }} />} />}
                  </FormField>
                  <FormField label="PAN" error={errors.pan?.message}>{(f) => <Input {...f} {...register('pan')} maxLength={10} className="font-mono uppercase" autoComplete="off" />}</FormField>
                  <PaymentTermsField control={control} register={register} errors={errors} terms={terms.data ?? []} />
                  {isCustomer && (
                    <FormField label="Credit limit (₹)" error={errors.creditLimit?.message} hint="Leave empty for no limit.">
                      {(f) => <Input {...f} {...register('creditLimit')} inputMode="decimal" className="tabular" />}
                    </FormField>
                  )}
                  <FormField label="Opening balance (₹)" error={errors.openingBalance?.message} hint={isCustomer ? 'What this customer owed you before you started using CORREM BOOKS. Posted to the ledger.' : 'What you owed this vendor before you started. Posted to the ledger.'}>
                    {(f) => <Input {...f} {...register('openingBalance')} inputMode="decimal" className="tabular" />}
                  </FormField>
                  <FormField label="Opening balance date" error={errors.openingBalanceDate?.message}>{(f) => <Input {...f} {...register('openingBalanceDate')} type="date" />}</FormField>
                </FormSection>
              </TabsContent>
              <TabsContent value="address" keepMounted>
                <AddressFields register={register} control={control} errors={errors} onCopy={() => { setValue('shipping', getValues('billing'), { shouldDirty: true }); }} />
              </TabsContent>
              <TabsContent value="contacts" keepMounted>
                <ContactsFields control={control} register={register} errors={errors} />
              </TabsContent>
              {!isCustomer && (
                <TabsContent value="bank" keepMounted>
                  <BankFields control={control} register={register} errors={errors} />
                </TabsContent>
              )}
              <TabsContent value="notes" keepMounted>
                <FormField label="Remarks" error={errors.notes?.message} hint="For internal use; not shown to the party.">{(f) => <Textarea {...f} {...register('notes')} rows={5} />}</FormField>
              </TabsContent>
            </CardBody>
          </Card>
        </Tabs>

        <FormActions>
          <Button type="submit" loading={save.isPending}>{existing ? 'Save changes' : `Save ${config.singular.toLowerCase()}`}</Button>
          <Button variant="outline" asChild>
            <Link to={existing ? `${config.basePath}/${existing.id}` : config.basePath}>Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}

function PaymentTermsField({ control, register, errors, terms }: { control: Control<PartyFormValues>; register: UseFormRegister<PartyFormValues>; errors: FieldErrors<PartyFormValues>; terms: { id: string; name: string; days: number }[] }) {
  const days = useWatch({ control, name: 'paymentTermDays' });
  const known = days === '' || terms.some((t) => String(t.days) === days);
  const [custom, setCustom] = useState(!known);
  return (
    <div className="flex gap-3">
      <FormField label="Payment terms" className="flex-1">
        {(f) => (
          <Controller
            control={control}
            name="paymentTermDays"
            render={({ field }) => (
              <NativeSelect
                {...f}
                value={custom ? 'custom' : field.value}
                onChange={(e) => {
                  if (e.target.value === 'custom') setCustom(true);
                  else { setCustom(false); field.onChange(e.target.value); }
                }}
              >
                <option value="">Organisation default</option>
                {terms.map((t) => <option key={t.id} value={String(t.days)}>{t.name}</option>)}
                <option value="custom">Custom…</option>
              </NativeSelect>
            )}
          />
        )}
      </FormField>
      {custom && (
        <FormField label="Days" error={errors.paymentTermDays?.message} className="w-28">
          {(f) => <Input {...f} {...register('paymentTermDays')} inputMode="numeric" className="tabular" />}
        </FormField>
      )}
    </div>
  );
}

function AddressFields({ register, control, errors, onCopy }: { register: UseFormRegister<PartyFormValues>; control: Control<PartyFormValues>; errors: FieldErrors<PartyFormValues>; onCopy: () => void }) {
  const block = (kind: 'billing' | 'shipping') => {
    const e = errors[kind];
    return (
      <fieldset className="space-y-4">
        <legend className="mb-3 flex w-full items-center justify-between text-sm font-semibold text-foreground">
          {kind === 'billing' ? 'Billing address' : 'Shipping address'}
          {kind === 'shipping' && <Button variant="link" size="sm" onClick={onCopy}>Copy billing address</Button>}
        </legend>
        <FormField label="Attention" error={e?.attention?.message}>{(f) => <Input {...f} {...register(`${kind}.attention`)} />}</FormField>
        <FormField label="Street address" error={e?.line1?.message}>{(f) => <Input {...f} {...register(`${kind}.line1`)} autoComplete="off" />}</FormField>
        <FormField label="Street address line 2" labelHidden error={e?.line2?.message}>{(f) => <Input {...f} {...register(`${kind}.line2`)} placeholder="Line 2" autoComplete="off" />}</FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="City" error={e?.city?.message}>{(f) => <Input {...f} {...register(`${kind}.city`)} />}</FormField>
          <FormField label="PIN code" error={e?.postalCode?.message}>{(f) => <Input {...f} {...register(`${kind}.postalCode`)} inputMode="numeric" />}</FormField>
        </div>
        <FormField label="State">
          {(f) => <Controller control={control} name={`${kind}.stateCode`} render={({ field }) => <StateSelect {...f} value={field.value} onChange={(v) => { field.onChange(v ?? ''); }} />} />}
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Country code" error={e?.country?.message} hint="Two letters, IN for India.">{(f) => <Input {...f} {...register(`${kind}.country`)} maxLength={2} className="uppercase" />}</FormField>
          <FormField label="Phone" error={e?.phone?.message}>{(f) => <Input {...f} {...register(`${kind}.phone`)} type="tel" />}</FormField>
        </div>
      </fieldset>
    );
  };
  return <div className="grid gap-8 md:grid-cols-2">{block('billing')}{block('shipping')}</div>;
}

function ContactsFields({ control, register, errors }: { control: Control<PartyFormValues>; register: UseFormRegister<PartyFormValues>; errors: FieldErrors<PartyFormValues> }) {
  const { fields, append, remove } = useFieldArray({ control, name: 'contacts' });
  return (
    <div className="space-y-4">
      {listErrorMessage(errors.contacts) && <InlineAlert tone="danger">{listErrorMessage(errors.contacts)}</InlineAlert>}
      {fields.length === 0 && <p className="text-sm text-muted-foreground">No contact persons. Add the people you deal with at this business.</p>}
      {fields.map((f, i) => {
        const e = errors.contacts?.[i];
        const n = String(i + 1);
        return (
          <fieldset key={f.id} className="rounded-lg border border-border p-4">
            <legend className="px-1 text-sm font-semibold text-foreground">Contact person {n}</legend>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
              <FormField label="Salutation">{(p) => <NativeSelect {...p} {...register(`contacts.${i}.salutation`)}>{SALUTATIONS.map((s) => <option key={s} value={s}>{s || '—'}</option>)}</NativeSelect>}</FormField>
              <FormField label="First name" required error={e?.firstName?.message}>{(p) => <Input {...p} {...register(`contacts.${i}.firstName`)} />}</FormField>
              <FormField label="Last name" error={e?.lastName?.message}>{(p) => <Input {...p} {...register(`contacts.${i}.lastName`)} />}</FormField>
              <FormField label="Email" error={e?.email?.message}>{(p) => <Input {...p} {...register(`contacts.${i}.email`)} type="email" />}</FormField>
              <FormField label="Work phone" error={e?.phone?.message}>{(p) => <Input {...p} {...register(`contacts.${i}.phone`)} type="tel" />}</FormField>
              <FormField label="Mobile" error={e?.mobile?.message}>{(p) => <Input {...p} {...register(`contacts.${i}.mobile`)} type="tel" />}</FormField>
              <FormField label="Designation" error={e?.designation?.message}>{(p) => <Input {...p} {...register(`contacts.${i}.designation`)} />}</FormField>
              <FormField label="Department" error={e?.department?.message}>{(p) => <Input {...p} {...register(`contacts.${i}.department`)} />}</FormField>
            </div>
            <div className="mt-3 flex items-center justify-between">
              <Controller
                control={control}
                name={`contacts.${i}.isPrimary`}
                render={({ field }) => (
                  <div className="flex items-center gap-2">
                    <Checkbox id={`contact-${f.id}-primary`} checked={field.value} onCheckedChange={field.onChange} />
                    <Label htmlFor={`contact-${f.id}-primary`} className="text-sm text-foreground">Primary contact</Label>
                  </div>
                )}
              />
              <Button variant="ghost" size="sm" icon={<DeleteIcon />} onClick={() => { remove(i); }}>Remove<span className="sr-only"> contact person {n}</span></Button>
            </div>
          </fieldset>
        );
      })}
      <Button variant="secondary" icon={<AddIcon />} disabled={fields.length >= 50} onClick={() => { append({ salutation: '', firstName: '', lastName: '', email: '', phone: '', mobile: '', designation: '', department: '', isPrimary: fields.length === 0 }); }}>
        Add contact person
      </Button>
    </div>
  );
}

function BankFields({ control, register, errors }: { control: Control<PartyFormValues>; register: UseFormRegister<PartyFormValues>; errors: FieldErrors<PartyFormValues> }) {
  const { fields, append, remove } = useFieldArray({ control, name: 'bankAccounts' });
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Account numbers are stored encrypted and shown masked. Leave the number empty on a saved account to keep it.</p>
      {listErrorMessage(errors.bankAccounts) && <InlineAlert tone="danger">{listErrorMessage(errors.bankAccounts)}</InlineAlert>}
      {fields.map((f, i) => {
        const e = errors.bankAccounts?.[i];
        const n = String(i + 1);
        return (
          <fieldset key={f.id} className="rounded-lg border border-border p-4">
            <legend className="px-1 text-sm font-semibold text-foreground">Bank account {n}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField label="Account holder name" required error={e?.accountHolderName?.message}>{(p) => <Input {...p} {...register(`bankAccounts.${i}.accountHolderName`)} />}</FormField>
              <FormField label="Bank name" required error={e?.bankName?.message}>{(p) => <Input {...p} {...register(`bankAccounts.${i}.bankName`)} />}</FormField>
              <FormField label="Account number" required={!f.id} error={e?.accountNumber?.message} hint={f.accountNumberMasked ? `Saved: ${f.accountNumberMasked}` : undefined}>
                {(p) => <Input {...p} {...register(`bankAccounts.${i}.accountNumber`)} inputMode="numeric" autoComplete="off" placeholder={f.accountNumberMasked ?? ''} />}
              </FormField>
              <FormField label="IFSC" required error={e?.ifsc?.message}>{(p) => <Input {...p} {...register(`bankAccounts.${i}.ifsc`)} maxLength={11} className="font-mono uppercase" />}</FormField>
            </div>
            <div className="mt-3 flex items-center justify-between">
              <Controller control={control} name={`bankAccounts.${i}.isPrimary`} render={({ field }) => (
                  <div className="flex items-center gap-2">
                    <Checkbox id={`bank-${f.id}-primary`} checked={field.value} onCheckedChange={field.onChange} />
                    <Label htmlFor={`bank-${f.id}-primary`} className="text-sm text-foreground">Primary account</Label>
                  </div>
                )} />
              <Button variant="ghost" size="sm" icon={<DeleteIcon />} onClick={() => { remove(i); }}>Remove<span className="sr-only"> bank account {n}</span></Button>
            </div>
          </fieldset>
        );
      })}
      <Button variant="secondary" icon={<AddIcon />} disabled={fields.length >= 10} onClick={() => { append({ accountHolderName: '', bankName: '', ifsc: '', accountNumber: '', isPrimary: fields.length === 0 }); }}>
        Add bank account
      </Button>
    </div>
  );
}
