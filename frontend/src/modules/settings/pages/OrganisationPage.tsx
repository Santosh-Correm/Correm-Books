import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { api, unwrap } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { StateSelect, useGstinCheck, useOrganisationSettings, usePaymentTerms } from '@/components/forms/entity-selects';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { RefreshIcon } from '@/constants/icons';
import { UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { formatDateTime } from '@/utils/dates';
import { CheckField } from '../components/fields';
import { SettingsLayout } from '../components/SettingsLayout';
import { DATE_FORMATS, formToBody, GSTIN_FORMAT, NUMBER_LOCALES, organisationSchema, settingsToForm, TIMEZONES, type OrganisationFormValues, type OrganisationSettings } from '../organisation-form';
import { MONTHS } from '../sections';

const TITLE = 'Organisation profile';

/** GET/PUT /settings/organisation with optimistic concurrency (version) and the backend's GST checks. */
export default function OrganisationPage() {
  const q = useOrganisationSettings();
  if (q.isPending) return <SettingsLayout title={TITLE}><PageLoader /></SettingsLayout>;
  if (q.error) return <SettingsLayout title={TITLE}><Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card></SettingsLayout>;
  return <OrganisationForm key={q.data.version} settings={q.data} />;
}

function OrganisationForm({ settings }: { settings: OrganisationSettings }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const canEdit = can('settings', 'edit');
  const terms = usePaymentTerms();
  const form = useForm<OrganisationFormValues>({ resolver: zodResolver(organisationSchema), defaultValues: settingsToForm(settings), mode: 'onTouched' });
  const { register, control, handleSubmit, setValue, getValues, setError, reset, formState } = form;
  const { errors, isDirty } = formState;
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  const [gstin, gstRegistered] = useWatch({ control, name: ['gstin', 'gstRegistered'] });
  const gstinUpper = gstin.trim().toUpperCase();
  const check = useGstinCheck(GSTIN_FORMAT.test(gstinUpper) ? gstinUpper : '');
  useEffect(() => {
    if (!check.data?.valid) return;
    if (!getValues('stateCode') && check.data.stateCode) setValue('stateCode', check.data.stateCode, { shouldDirty: true, shouldValidate: true });
    if (!getValues('pan') && check.data.pan) setValue('pan', check.data.pan, { shouldDirty: true, shouldValidate: true });
  }, [check.data, getValues, setValue]);

  const save = useMutation({
    mutationFn: (v: OrganisationFormValues) => unwrap(api.PUT('/api/v1/settings/organisation', { body: formToBody(v, settings.version) })),
    onSuccess: (data) => {
      notify.success('Organisation profile saved');
      qc.setQueryData(['settings', 'organisation'], data);
    },
    onError: (err) => {
      const e = asApiError(err);
      if (e.code === 'CONCURRENT_UPDATE') {
        setConflict(true);
        setFormError(null);
        return;
      }
      const attached = applyServerErrors(err, setError);
      setFormError(attached > 0 ? 'Some details need attention. They are marked below.' : e.message);
    },
  });

  const onSubmit = handleSubmit(
    (v) => { setFormError(null); setConflict(false); save.mutate(v); },
    () => { setFormError('Some details need attention. They are marked below.'); },
  );

  return (
    <SettingsLayout title={TITLE} description={`Last changed ${formatDateTime(settings.updatedAt)}.`}>
      <UnsavedChangesGuard when={isDirty && !save.isPending} />
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-6">
        {!canEdit && <InlineAlert tone="info">Your role can view these settings but not change them.</InlineAlert>}
        {conflict && (
          <InlineAlert tone="danger" title="Not saved: someone else changed these settings">
            <p>Your changes were not saved because the profile was changed after you opened it. Reload to see the current values, then make your changes again.</p>
            <Button className="mt-2" size="sm" variant="secondary" icon={<RefreshIcon />} onClick={() => void qc.invalidateQueries({ queryKey: ['settings', 'organisation'] })}>
              Reload settings
            </Button>
          </InlineAlert>
        )}
        {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}

        <fieldset disabled={!canEdit || save.isPending} className="min-w-0 space-y-6">
          <legend className="sr-only">Organisation profile</legend>
          <Card>
            <CardBody className="pt-6">
              <FormSection title="Business" description="Printed on invoices, bills and reports.">
                <FormField label="Legal name" required error={errors.legalName?.message}>{(f) => <Input {...f} {...register('legalName')} autoComplete="organization" />}</FormField>
                <FormField label="Trade name" error={errors.tradeName?.message} hint="If you trade under another name.">{(f) => <Input {...f} {...register('tradeName')} />}</FormField>
                <FormField label="Email" error={errors.email?.message}>{(f) => <Input {...f} {...register('email')} type="email" autoComplete="email" />}</FormField>
                <FormField label="Phone" error={errors.phone?.message}>{(f) => <Input {...f} {...register('phone')} type="tel" autoComplete="tel" />}</FormField>
                <FormField label="Website" error={errors.website?.message}>{(f) => <Input {...f} {...register('website')} type="url" placeholder="https://" />}</FormField>
              </FormSection>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="pt-6">
              <FormSection title="GST registration" description="Decides how GST is charged. GSTIN checks are structural and offline; nothing is verified with the GST Network.">
                <div className="space-y-3 md:col-span-2">
                  <Controller control={control} name="gstRegistered" render={({ field }) => <CheckField label="Registered under GST" description="The business has a GSTIN and charges GST on its supplies." checked={field.value} onChange={field.onChange} disabled={!canEdit} />} />
                  <Controller
                    control={control}
                    name="compositionScheme"
                    render={({ field }) => (
                      <CheckField label="Composition scheme" description="Pays GST at a fixed rate on turnover and cannot charge GST on invoices." checked={field.value} onChange={field.onChange} disabled={!canEdit} error={errors.compositionScheme?.message} />
                    )}
                  />
                </div>
                <FormField
                  label="GSTIN"
                  required={gstRegistered}
                  error={errors.gstin?.message ?? (check.data && !check.data.valid ? (check.data.message ?? 'This GSTIN is not valid') : undefined)}
                  hint={check.data?.valid ? `Format checked offline · ${check.data.stateName ?? ''}. Not verified with the GST Network.` : '15 characters, e.g. 27AAPFU0939F1ZV'}
                >
                  {(f) => <Input {...f} {...register('gstin')} maxLength={15} className="font-mono uppercase" autoComplete="off" />}
                </FormField>
                <FormField label="PAN" error={errors.pan?.message}>{(f) => <Input {...f} {...register('pan')} maxLength={10} className="font-mono uppercase" autoComplete="off" />}</FormField>
                <FormField label="State" required={gstRegistered} error={errors.stateCode?.message} hint="Your place of business; decides CGST + SGST or IGST.">
                  {(f) => <Controller control={control} name="stateCode" render={({ field }) => <StateSelect {...f} value={field.value} onChange={(v) => { field.onChange(v ?? ''); }} />} />}
                </FormField>
                <FormField label="GST return filing" error={errors.gstFilingFrequency?.message} hint="Quarterly for the QRMP scheme. Decides the periods listed under GST → Returns.">
                  {(f) => (
                    <NativeSelect {...f} {...register('gstFilingFrequency')} disabled={!canEdit}>
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly (QRMP)</option>
                    </NativeSelect>
                  )}
                </FormField>
                <div className="md:col-span-2">
                  <Controller
                    control={control}
                    name="eInvoicingEnabled"
                    render={({ field }) => (
                      <CheckField
                        label="e-Invoicing"
                        description="Prepare e-invoice JSON for invoices and credit notes to registered, SEZ and export customers, and record the IRN you get from the Invoice Registration Portal. Nothing is sent to the IRP from here."
                        checked={field.value}
                        onChange={field.onChange}
                        disabled={!canEdit}
                        error={errors.eInvoicingEnabled?.message}
                      />
                    )}
                  />
                </div>
              </FormSection>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="pt-6">
              <FormSection title="Address">
                <FormField label="Address line 1" error={errors.addressLine1?.message} className="md:col-span-2">{(f) => <Input {...f} {...register('addressLine1')} autoComplete="address-line1" />}</FormField>
                <FormField label="Address line 2" error={errors.addressLine2?.message} className="md:col-span-2">{(f) => <Input {...f} {...register('addressLine2')} autoComplete="address-line2" />}</FormField>
                <FormField label="City" error={errors.city?.message}>{(f) => <Input {...f} {...register('city')} autoComplete="address-level2" />}</FormField>
                <FormField label="PIN code" error={errors.postalCode?.message}>{(f) => <Input {...f} {...register('postalCode')} inputMode="numeric" maxLength={6} autoComplete="postal-code" />}</FormField>
                <FormField label="Country" hint="Set when the organisation was created.">{(f) => <Input {...f} value={settings.country === 'IN' ? 'India' : settings.country} readOnly />}</FormField>
              </FormSection>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="pt-6">
              <FormSection title="Financial year and formats">
                <FormField label="Financial year starts in" required error={errors.fiscalYearStartMonth?.message} hint="Used for report periods and the balance sheet's current-year earnings.">
                  {(f) => (
                    <NativeSelect {...f} {...register('fiscalYearStartMonth')}>
                      {MONTHS.map((m, i) => (
                        <option key={m} value={String(i + 1)}>{m}</option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
                <FormField label="Date format" required error={errors.dateFormat?.message}>
                  {(f) => (
                    <NativeSelect {...f} {...register('dateFormat')}>
                      {DATE_FORMATS.map((d) => <option key={d} value={d}>{d}</option>)}
                    </NativeSelect>
                  )}
                </FormField>
                <FormField label="Number format" hint="Indian grouping is the only format the backend offers.">
                  {(f) => (
                    <NativeSelect {...f} {...register('numberLocale')}>
                      {NUMBER_LOCALES.map((n) => <option key={n.value} value={n.value}>{n.label}</option>)}
                    </NativeSelect>
                  )}
                </FormField>
                <FormField label="Time zone" hint="India Standard Time is the only time zone the backend offers.">
                  {(f) => (
                    <NativeSelect {...f} {...register('timezone')}>
                      {TIMEZONES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </NativeSelect>
                  )}
                </FormField>
                <FormField label="Base currency" hint="Other currencies are not supported yet.">{(f) => <Input {...f} value={settings.baseCurrency} readOnly />}</FormField>
              </FormSection>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="pt-6">
              <FormSection title="Transactions">
                <div className="space-y-3 md:col-span-2">
                  <Controller control={control} name="pricesIncludeTax" render={({ field }) => <CheckField label="Prices include tax" description="Item rates entered on documents already include GST (tax-inclusive)." checked={field.value} onChange={field.onChange} disabled={!canEdit} />} />
                  <Controller control={control} name="roundOffTotals" render={({ field }) => <CheckField label="Round off totals" description="Round document totals to the nearest rupee and post the difference as round-off." checked={field.value} onChange={field.onChange} disabled={!canEdit} />} />
                  <Controller control={control} name="inventoryEnabled" render={({ field }) => <CheckField label="Track inventory" description="Keep stock quantities for goods items." checked={field.value} onChange={field.onChange} disabled={!canEdit} />} />
                </div>
                <FormField label="Default payment term" error={errors.defaultPaymentTermId?.message} hint="Suggested on new invoices and bills. Manage terms under Payment terms.">
                  {(f) => (
                    <NativeSelect {...f} {...register('defaultPaymentTermId')}>
                      <option value="">None (due on receipt)</option>
                      {terms.data?.map((t) => (
                        <option key={t.id} value={t.id}>{t.name} ({t.days} days)</option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
              </FormSection>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="pt-6">
              <FormSection title="Invoice defaults" description="Pre-filled on new invoices; you can change them on each invoice.">
                <FormField label="Customer notes" error={errors.invoiceNotes?.message} className="md:col-span-2" hint="Up to 2,000 characters.">{(f) => <Textarea {...f} {...register('invoiceNotes')} rows={3} />}</FormField>
                <FormField label="Terms and conditions" error={errors.invoiceTerms?.message} className="md:col-span-2" hint="Up to 5,000 characters.">{(f) => <Textarea {...f} {...register('invoiceTerms')} rows={5} />}</FormField>
              </FormSection>
            </CardBody>
          </Card>
        </fieldset>

        {canEdit && (
          <FormActions>
            <Button type="submit" loading={save.isPending} disabled={!isDirty}>
              Save changes
            </Button>
            <Button variant="ghost" disabled={!isDirty || save.isPending} onClick={() => { reset(); setFormError(null); }}>
              Discard changes
            </Button>
            {!isDirty && <span className="text-sm text-muted-foreground">No unsaved changes</span>}
          </FormActions>
        )}
      </form>
    </SettingsLayout>
  );
}
