import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Controller, useFieldArray, useForm, useWatch, type Control } from 'react-hook-form';
import { Link } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { useGstStates } from '@/components/forms/entity-selects';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { listErrorMessage } from '@/components/forms/list-error';
import { applyServerErrors } from '@/components/forms/server-errors';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Checkbox, Switch } from '@/components/ui/checkbox';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { AddIcon, DeleteIcon, RefreshIcon, ReportsIcon } from '@/constants/icons';
import { UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { formatDateTime } from '@/utils/dates';
import { accountLabel, payrollApi, payrollKeys, STATUTORY_CONFIRMATION, type StatutorySettings } from '../api';
import { applyRuleField, StatutoryNotice } from '../components/shared';
import { emptySlab, MONTHS, settingsToForm, sortSlabs, statutoryFormSchema, statutoryFormToBody, type StatutoryFormValues } from '../components/statutory-settings-model';

/**
 * Payroll settings → Statutory deductions. PF, ESI, professional tax and TDS
 * are worked out only from what the organisation enters here; nothing is built
 * in and nothing is verified as compliant.
 */
export default function PayrollSettingsPage() {
  const q = useQuery({ queryKey: payrollKeys.statutorySettings, queryFn: ({ signal }) => payrollApi.statutorySettings(signal) });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  return <StatutorySettingsForm key={String(q.data.version)} settings={q.data} />;
}

type AccountKey = 'pfPayableAccountId' | 'esiPayableAccountId' | 'ptPayableAccountId' | 'tdsPayableAccountId' | 'employerContributionAccountId';

function StatutorySettingsForm({ settings }: { settings: StatutorySettings }) {
  const qc = useQueryClient();
  const { can } = useSession();
  const mayEdit = can('payroll', 'edit');
  const states = useGstStates();
  const form = useForm<StatutoryFormValues>({ resolver: zodResolver(statutoryFormSchema), defaultValues: settingsToForm(settings), mode: 'onTouched' });
  const { register, control, handleSubmit, setValue, getValues, setError, formState } = form;
  const { errors, isDirty } = formState;
  const slabs = useFieldArray({ control, name: 'ptSlabs' });
  const [pfOn, esiOn, ptOn, tdsOn] = useWatch({ control, name: ['pfEnabled', 'esiEnabled', 'ptEnabled', 'tdsEnabled'] });
  const anyOn = pfOn || esiOn || ptOn || tdsOn;
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  const invalidateRuns = () => {
    void qc.invalidateQueries({ queryKey: payrollKeys.defaults });
    void qc.invalidateQueries({ predicate: (x) => x.queryKey[0] === 'payroll-runs' && x.queryKey[1] !== 'list' });
  };

  const save = useMutation({
    mutationFn: (v: StatutoryFormValues) => payrollApi.saveStatutorySettings(statutoryFormToBody(v, settings.version)),
    onSuccess: (saved) => {
      qc.setQueryData(payrollKeys.statutorySettings, saved);
      invalidateRuns();
      void qc.invalidateQueries({ queryKey: ['audit-logs'] });
      notify.success('Payroll settings saved', saved.anyEnabled ? 'Draft runs calculated with the old settings must be recalculated before approval.' : 'Statutory deductions are switched off.');
      setFormError(null);
    },
    onError: (err) => {
      const e = asApiError(err);
      let attached = applyServerErrors(err, setError);
      if (applyRuleField(err, setError)) attached++;
      setConflict(e.code === 'CONCURRENT_UPDATE');
      if (e.code === 'CONCURRENT_UPDATE') setFormError('Someone else changed the payroll settings while you were editing. Reload them to see their changes, then make yours again.');
      else if (attached === 0) setFormError(e.message);
      else setFormError(e.rule ? e.message : 'Some details need attention. They are marked below.');
    },
  });

  const defaults = useMutation({
    mutationFn: () => payrollApi.createDefaultAccounts(),
    onSuccess: async (res) => {
      // Refresh the account lists first so the new accounts can be chosen, then fill only the empty choices.
      await qc.invalidateQueries({ queryKey: payrollKeys.statutorySettings });
      const fill = (key: AccountKey, id: string | null) => {
        if (id && getValues(key) === '') setValue(key, id, { shouldDirty: true, shouldValidate: true });
      };
      fill('pfPayableAccountId', res.pfPayableAccountId);
      fill('esiPayableAccountId', res.esiPayableAccountId);
      fill('ptPayableAccountId', res.ptPayableAccountId);
      fill('employerContributionAccountId', res.employerContributionAccountId);
      fill('tdsPayableAccountId', res.tdsPayableAccountId);
      void qc.invalidateQueries({ queryKey: ['accounts'] });
      setCreated(
        res.created.length > 0
          ? `Created ${res.created.join(', ')}. Empty account choices below now use them; save the settings to keep them.`
          : 'The default accounts already exist; empty account choices below now use them. Save the settings to keep them.',
      );
    },
    onError: (err) => { notify.error(err, 'Could not create the default accounts'); },
  });

  const onSubmit = handleSubmit(
    (v) => {
      setFormError(null);
      // The backend wants each state's slabs in ascending order: put them in that order on screen too, so errors point at the right row.
      const ordered = sortSlabs(v.ptSlabs);
      if (ordered.some((s, i) => s !== v.ptSlabs[i])) slabs.replace(ordered);
      save.mutate({ ...v, ptSlabs: ordered });
    },
    () => { setFormError('Some details need attention. They are marked below.'); },
  );

  const liability = settings.accountOptions.liability;
  const expense = settings.accountOptions.expense;
  const slabsError = listErrorMessage(errors.ptSlabs);
  const stateOptions = states.data ?? [];

  return (
    <PageContainer>
      <PageHeader
        title="Payroll settings"
        description="Statutory deductions: PF, ESI, professional tax and TDS on salary, from the rates your organisation enters."
        breadcrumbs={[{ label: 'Payroll', to: '/employees/payroll' }, { label: 'Payroll settings' }]}
        actions={
          <Button variant="outline" asChild icon={<ReportsIcon />}>
            <Link to="/employees/payroll/statutory-summary">Statutory summary</Link>
          </Button>
        }
      />
      <UnsavedChangesGuard when={isDirty} />
      <form onSubmit={(ev) => void onSubmit(ev)} noValidate className="space-y-6">
        <StatutoryNotice>
          <p className="mt-1">
            Nothing is built in: CORREM BOOKS has no PF, ESI or professional tax rates of its own and does not decide who they apply to. Enter the rates, ceilings and slabs your organisation uses,
            as checked by you or your tax adviser. Payroll runs are worked out from them when saved; approved runs keep the figures they were posted with.
          </p>
          <p className="mt-1">{settings.rounding}</p>
        </StatutoryNotice>
        {!mayEdit && (
          <InlineAlert tone="info" title="View only">
            You can see these settings but not change them. Ask someone who can edit payroll.
          </InlineAlert>
        )}
        {formError && (
          <InlineAlert tone="danger" title="Not saved">
            {formError}
            {conflict && (
              <div className="mt-2">
                <Button size="sm" variant="secondary" icon={<RefreshIcon />} onClick={() => void qc.invalidateQueries({ queryKey: payrollKeys.statutorySettings })}>
                  Reload the latest version
                </Button>
              </div>
            )}
          </InlineAlert>
        )}

        <fieldset disabled={!mayEdit} className="min-w-0 space-y-6">
          <legend className="sr-only">Statutory deductions</legend>
          <Card>
            <CardHeader
              title="Status"
              description={
                settings.version === 0
                  ? 'Not saved yet: every statutory deduction is off.'
                  : settings.confirmedAt
                    ? `Last confirmed by ${settings.confirmedBy ?? 'a user'} on ${formatDateTime(settings.confirmedAt)}.`
                    : 'Everything is switched off.'
              }
            />
            <CardBody>
              <ul className="grid gap-2 text-sm sm:grid-cols-2 xl:grid-cols-4">
                <StatusItem on={settings.pfEnabled}>Provident fund (PF)</StatusItem>
                <StatusItem on={settings.esiEnabled}>Employees&apos; State Insurance (ESI)</StatusItem>
                <StatusItem on={settings.ptEnabled}>Professional tax</StatusItem>
                <StatusItem on={settings.tdsEnabled}>TDS on salary</StatusItem>
              </ul>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Accounts"
              description="PF, ESI, professional tax and TDS withheld are credited to other current liability accounts; the employer PF and ESI contributions are debited to an expense account."
              action={
                mayEdit ? (
                  <Button type="button" size="sm" variant="secondary" icon={<AddIcon />} loading={defaults.isPending} onClick={() => { defaults.mutate(); }}>
                    Create default accounts
                  </Button>
                ) : undefined
              }
            />
            <CardBody className="space-y-4">
              <p className="text-sm text-muted-foreground">
                “Create default accounts” adds any of PF Payable, ESI Payable, Professional Tax Payable (other current liability) and Employer PF &amp; ESI Contribution (expense) that your chart of
                accounts does not have yet, and reuses those that exist. TDS uses the system TDS Payable account unless you choose another.
              </p>
              {created && (
                <InlineAlert tone="success">{created}</InlineAlert>
              )}
              <FormSection title="Accounts used when a run is approved">
                <AccountSelect control={control} name="pfPayableAccountId" label="PF payable account" required={pfOn} error={errors.pfPayableAccountId?.message} options={liability} />
                <AccountSelect control={control} name="esiPayableAccountId" label="ESI payable account" required={esiOn} error={errors.esiPayableAccountId?.message} options={liability} />
                <AccountSelect control={control} name="ptPayableAccountId" label="Professional tax payable account" required={ptOn} error={errors.ptPayableAccountId?.message} options={liability} />
                <AccountSelect
                  control={control}
                  name="tdsPayableAccountId"
                  label="TDS payable account"
                  required={tdsOn}
                  error={errors.tdsPayableAccountId?.message}
                  options={liability}
                  hint={settings.systemTdsPayableAccountId ? 'The system TDS Payable account unless you choose another.' : undefined}
                />
                <AccountSelect
                  control={control}
                  name="employerContributionAccountId"
                  label="Employer contributions expense account"
                  required={pfOn || esiOn}
                  error={errors.employerContributionAccountId?.message}
                  options={expense}
                  hint="Debited with the employer PF and ESI shares, on top of gross pay."
                />
              </FormSection>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="space-y-4 pt-6">
              <SectionSwitch control={control} name="pfEnabled" id="statutory-pf" label="Deduct provident fund (PF)" />
              <FormSection
                title="Provident fund"
                description="PF is worked out on each employee's PF wages — the earnings ticked “Counts toward PF wages” — up to the ceiling, for employees marked “PF applies”."
              >
                <FormField label="Employee PF rate (%)" required={pfOn} error={errors.pfEmployeeRate?.message} hint="Deducted from the employee's pay.">
                  {(f) => <Input {...f} {...register('pfEmployeeRate')} inputMode="decimal" maxLength={8} autoComplete="off" className="text-right font-mono" />}
                </FormField>
                <FormField label="Employer PF rate (%)" required={pfOn} error={errors.pfEmployerRate?.message} hint="Paid by the organisation on top of gross pay.">
                  {(f) => <Input {...f} {...register('pfEmployerRate')} inputMode="decimal" maxLength={8} autoComplete="off" className="text-right font-mono" />}
                </FormField>
                <FormField label="PF wage ceiling (₹ a month)" error={errors.pfWageCeiling?.message} hint="PF wages above this are not counted. Leave empty for no ceiling.">
                  {(f) => <Input {...f} {...register('pfWageCeiling')} inputMode="decimal" maxLength={20} autoComplete="off" className="text-right font-mono" />}
                </FormField>
              </FormSection>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="space-y-4 pt-6">
              <SectionSwitch control={control} name="esiEnabled" id="statutory-esi" label="Deduct Employees' State Insurance (ESI)" />
              <FormSection title="Employees' State Insurance" description="ESI is worked out on gross pay, for employees marked “ESI applies” whose gross pay for the month is within the limit.">
                <FormField label="Employee ESI rate (%)" required={esiOn} error={errors.esiEmployeeRate?.message} hint="Deducted from the employee's pay.">
                  {(f) => <Input {...f} {...register('esiEmployeeRate')} inputMode="decimal" maxLength={8} autoComplete="off" className="text-right font-mono" />}
                </FormField>
                <FormField label="Employer ESI rate (%)" required={esiOn} error={errors.esiEmployerRate?.message} hint="Paid by the organisation on top of gross pay.">
                  {(f) => <Input {...f} {...register('esiEmployerRate')} inputMode="decimal" maxLength={8} autoComplete="off" className="text-right font-mono" />}
                </FormField>
                <FormField label="ESI gross pay limit (₹ a month)" error={errors.esiWageLimit?.message} hint="Employees whose gross pay is above this are not covered that month. Leave empty for no limit.">
                  {(f) => <Input {...f} {...register('esiWageLimit')} inputMode="decimal" maxLength={20} autoComplete="off" className="text-right font-mono" />}
                </FormField>
              </FormSection>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="space-y-4 pt-6">
              <SectionSwitch control={control} name="ptEnabled" id="statutory-pt" label="Deduct professional tax" />
              <FormSection
                title="Professional tax slabs"
                description="Per state: the slab whose range holds the employee's monthly gross pay gives the amount, using the employee's work location state. From and to are both included; leave “to” empty on the highest slab. A special month (if any) deducts its own amount instead."
              >
                <div className="md:col-span-2">
                  {slabs.fields.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No slabs yet.</p>
                  ) : (
                    <div className="overflow-x-auto rounded-md border border-border scrollbar-thin">
                      <table className="w-full min-w-[860px] border-collapse text-sm">
                        <caption className="sr-only">Professional tax slabs</caption>
                        <thead className="bg-surface-muted">
                          <tr className="border-b border-border text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                            <th scope="col" className="w-48 px-3 py-2">State</th>
                            <th scope="col" className="px-3 py-2 text-right">Gross from (₹)</th>
                            <th scope="col" className="px-3 py-2 text-right">Gross to (₹)</th>
                            <th scope="col" className="px-3 py-2 text-right">Monthly amount (₹)</th>
                            <th scope="col" className="w-36 px-3 py-2">Special month</th>
                            <th scope="col" className="px-3 py-2 text-right">Special amount (₹)</th>
                            <th scope="col" className="w-12 px-3 py-2"><span className="sr-only">Remove</span></th>
                          </tr>
                        </thead>
                        <tbody>
                          {slabs.fields.map((field, i) => {
                            const n = String(i + 1);
                            const rowErrors = errors.ptSlabs?.[i];
                            const rowMessage = rowErrors?.message;
                            return (
                              <tr key={field.id} className="border-b border-border align-top last:border-b-0">
                                <td className="px-2 py-2">
                                  <FormField label={`Slab ${n} state`} labelHidden error={rowErrors?.stateCode?.message ?? rowMessage}>
                                    {(f) => (
                                      <NativeSelect {...f} {...register(`ptSlabs.${i}.stateCode`)}>
                                        <option value="">Choose a state</option>
                                        {stateOptions.map((s) => <option key={s.code} value={s.code}>{s.code} · {s.name}</option>)}
                                      </NativeSelect>
                                    )}
                                  </FormField>
                                </td>
                                <td className="px-2 py-2">
                                  <FormField label={`Slab ${n} gross from in rupees`} labelHidden error={rowErrors?.minMonthlyGross?.message}>
                                    {(f) => <Input {...f} {...register(`ptSlabs.${i}.minMonthlyGross`)} inputMode="decimal" maxLength={20} autoComplete="off" className="text-right font-mono" />}
                                  </FormField>
                                </td>
                                <td className="px-2 py-2">
                                  <FormField label={`Slab ${n} gross to in rupees`} labelHidden error={rowErrors?.maxMonthlyGross?.message}>
                                    {(f) => <Input {...f} {...register(`ptSlabs.${i}.maxMonthlyGross`)} inputMode="decimal" maxLength={20} autoComplete="off" placeholder="No limit" className="text-right font-mono" />}
                                  </FormField>
                                </td>
                                <td className="px-2 py-2">
                                  <FormField label={`Slab ${n} monthly amount in rupees`} labelHidden error={rowErrors?.monthlyAmount?.message}>
                                    {(f) => <Input {...f} {...register(`ptSlabs.${i}.monthlyAmount`)} inputMode="decimal" maxLength={20} autoComplete="off" className="text-right font-mono" />}
                                  </FormField>
                                </td>
                                <td className="px-2 py-2">
                                  <FormField label={`Slab ${n} special month`} labelHidden error={rowErrors?.specialMonth?.message}>
                                    {(f) => (
                                      <NativeSelect {...f} {...register(`ptSlabs.${i}.specialMonth`)}>
                                        <option value="">None</option>
                                        {MONTHS.map((m, k) => <option key={m} value={String(k + 1)}>{m}</option>)}
                                      </NativeSelect>
                                    )}
                                  </FormField>
                                </td>
                                <td className="px-2 py-2">
                                  <FormField label={`Slab ${n} special amount in rupees`} labelHidden error={rowErrors?.specialAmount?.message}>
                                    {(f) => <Input {...f} {...register(`ptSlabs.${i}.specialAmount`)} inputMode="decimal" maxLength={20} autoComplete="off" className="text-right font-mono" />}
                                  </FormField>
                                </td>
                                <td className="px-2 py-2">
                                  <Button variant="ghost" size="icon-sm" aria-label={`Remove slab ${n}`} onClick={() => { slabs.remove(i); }}>
                                    <DeleteIcon aria-hidden="true" />
                                  </Button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {slabsError && <InlineAlert tone="danger" className="mt-3">{slabsError}</InlineAlert>}
                  <div className="mt-3">
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<AddIcon />}
                      disabled={slabs.fields.length >= 200}
                      // The new row's state box has focus; leaving it on mouse-down would show its "Choose the state"
                      // message, push this button down mid-click and lose the click. Keep focus until the click lands.
                      onMouseDown={(e) => { e.preventDefault(); }}
                      onClick={() => { slabs.append(emptySlab(getValues('ptSlabs').at(-1)?.stateCode ?? '')); }}
                    >
                      Add slab
                    </Button>
                  </div>
                </div>
              </FormSection>
            </CardBody>
          </Card>

          <Card>
            <CardBody className="space-y-4 pt-6">
              <SectionSwitch control={control} name="tdsEnabled" id="statutory-tds" label="Deduct TDS on salary" />
              <p className="text-sm text-muted-foreground">
                TDS is the monthly amount entered on each employee (Monthly TDS on salary). CORREM BOOKS does not calculate income tax; work the amount out with your tax adviser.
              </p>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Confirmation" description="Needed every time you save settings with anything switched on. Who confirmed and when is recorded." />
            <CardBody>
              <div className="flex items-start gap-2">
                <Controller
                  control={control}
                  name="confirm"
                  render={({ field }) => (
                    <Checkbox
                      id="statutory-confirm"
                      className="mt-0.5"
                      checked={field.value}
                      onCheckedChange={(v) => { field.onChange(v); }}
                    />
                  )}
                />
                <Label htmlFor="statutory-confirm" className="text-sm font-normal text-foreground">{STATUTORY_CONFIRMATION}</Label>
              </div>
              {errors.confirm?.message && <p id="statutory-confirm-error" className="mt-1 text-xs font-medium text-danger">{errors.confirm.message}</p>}
              {!anyOn && <p className="mt-2 text-xs text-muted-foreground">Everything is switched off, so no confirmation is needed to save.</p>}
            </CardBody>
          </Card>
        </fieldset>

        {mayEdit && (
          <FormActions>
            <Button type="submit" loading={save.isPending}>
              Save settings
            </Button>
            <Button variant="outline" asChild>
              <Link to="/employees/payroll">Back to payroll</Link>
            </Button>
          </FormActions>
        )}
      </form>
    </PageContainer>
  );
}

function StatusItem({ on, children }: { on: boolean; children: ReactNode }) {
  return (
    <li className="flex items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
      <span>{children}</span>
      <span className={on ? 'font-medium text-foreground' : 'text-muted-foreground'}>{on ? 'On' : 'Off'}</span>
    </li>
  );
}

function SectionSwitch({ control, name, id, label }: { control: Control<StatutoryFormValues>; name: 'pfEnabled' | 'esiEnabled' | 'ptEnabled' | 'tdsEnabled'; id: string; label: string }) {
  return (
    <div className="flex items-center gap-3">
      <Controller control={control} name={name} render={({ field }) => <Switch id={id} checked={field.value} onCheckedChange={(v) => { field.onChange(v); }} />} />
      <Label htmlFor={id} className="text-base font-semibold text-foreground">{label}</Label>
    </div>
  );
}

function AccountSelect({
  control,
  name,
  label,
  required,
  error,
  options,
  hint,
}: {
  control: Control<StatutoryFormValues>;
  name: AccountKey;
  label: string;
  required: boolean;
  error: string | undefined;
  options: readonly { id: string; name: string; code: string | null }[];
  hint?: string | undefined;
}) {
  return (
    <FormField label={label} required={required} error={error} hint={hint}>
      {(f) => (
        <Controller
          control={control}
          name={name}
          render={({ field }) => (
            <NativeSelect {...f} name={field.name} ref={field.ref} value={field.value} onBlur={field.onBlur} onChange={(ev) => { field.onChange(ev.target.value); }}>
              <option value="">None</option>
              {options.map((a) => <option key={a.id} value={a.id}>{accountLabel(a)}</option>)}
              {field.value !== '' && !options.some((a) => a.id === field.value) && <option value={field.value}>Chosen account (no longer usable)</option>}
            </NativeSelect>
          )}
        />
      )}
    </FormField>
  );
}
