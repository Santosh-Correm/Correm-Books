import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { StateSelect } from '@/components/forms/entity-selects';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RefreshIcon } from '@/constants/icons';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { employeeApi, employeeKeys, type Employee } from '../api';
import {
  EMPLOYEE_FIELD_MAP, emptyEmployeeForm, employeeFormSchema, employeeFormToCreateBody, employeeFormToUpdateBody, employeeToForm, needsAccountNumber, type EmployeeFormValues,
} from '../components/employee-form-model';
import { PayComponentsEditor } from '../components/pay-components-editor';
import { applyRuleField } from '../components/shared';

/** Add or edit an employee: basic details, salary bank account (write-only number), standing monthly pay, statutory details and notes. */
export default function EmployeeFormPage() {
  const { id } = useParams();
  const existing = useQuery({ queryKey: employeeKeys.one(id ?? ''), queryFn: ({ signal }) => employeeApi.get(id ?? '', signal), enabled: !!id });
  if (id && existing.isPending) return <PageLoader />;
  if (id && existing.error) return <PageContainer><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></PageContainer>;
  const e = existing.data;
  return <EmployeeForm key={e ? `${e.id}-${String(e.version)}` : 'new'} existing={e} defaults={e ? employeeToForm(e) : emptyEmployeeForm()} />;
}

function EmployeeForm({ existing, defaults }: { existing: Employee | undefined; defaults: EmployeeFormValues }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useSession();
  const form = useForm<EmployeeFormValues>({ resolver: zodResolver(employeeFormSchema), defaultValues: defaults, mode: 'onTouched' });
  const { register, control, handleSubmit, setValue, setError, formState } = form;
  const { errors, isDirty } = formState;
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [storedLast4, replace, removed] = useWatch({ control, name: ['bankStoredLast4', 'bankReplace', 'bankRemoved'] });
  const showNumberInput = needsAccountNumber({ bankStoredLast4: storedLast4, bankReplace: replace, bankRemoved: removed });

  const save = useMutation({
    mutationFn: (v: EmployeeFormValues) => (existing ? employeeApi.update(existing.id, employeeFormToUpdateBody(v, existing.version)) : employeeApi.create(employeeFormToCreateBody(v))),
    onSuccess: (saved) => {
      qc.setQueryData(employeeKeys.one(saved.id), saved);
      void qc.invalidateQueries({ queryKey: ['employees', 'list'] });
      void qc.invalidateQueries({ queryKey: employeeKeys.departments });
      void qc.invalidateQueries({ queryKey: ['payroll-runs', 'defaults'] });
      notify.success(existing ? 'Employee updated' : 'Employee added', `${saved.employeeNumber} · ${saved.displayName}`);
      void navigate(`/employees/${saved.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      let attached = applyServerErrors(err, setError, EMPLOYEE_FIELD_MAP);
      if (applyRuleField(err, setError, EMPLOYEE_FIELD_MAP)) attached++;
      setConflict(e.code === 'CONCURRENT_UPDATE');
      if (e.code === 'CONCURRENT_UPDATE') setFormError('Someone else changed this employee while you were editing. Reload it to see their changes, then make yours again.');
      else if (attached === 0) setFormError(e.message);
      else setFormError('Some details need attention. They are marked below.');
    },
  });

  const onSubmit = handleSubmit(
    (v) => { setFormError(null); save.mutate(v); },
    () => { setFormError('Some details need attention. They are marked below.'); },
  );
  const title = existing ? `Edit ${existing.displayName}` : 'New employee';

  return (
    <PageContainer width="narrow">
      <PageHeader
        title={title}
        status={existing ? <StatusBadge status={existing.status} /> : undefined}
        breadcrumbs={[{ label: 'Employees', to: '/employees' }, ...(existing ? [{ label: existing.displayName, to: `/employees/${existing.id}` }] : []), { label: existing ? 'Edit' : 'New' }]}
      />
      <UnsavedChangesGuard when={isDirty} />
      <form onSubmit={(ev) => void onSubmit(ev)} noValidate className="space-y-6">
        {formError && (
          <InlineAlert tone="danger" title="Not saved">
            {formError}
            {conflict && existing && (
              <div className="mt-2">
                <Button size="sm" variant="secondary" icon={<RefreshIcon />} onClick={() => void qc.invalidateQueries({ queryKey: employeeKeys.one(existing.id) })}>
                  Reload the latest version
                </Button>
              </div>
            )}
          </InlineAlert>
        )}

        <Card>
          <CardBody className="pt-6">
            <FormSection title="Basic details">
              <FormField label="First name" required error={errors.firstName?.message}>
                {(f) => <Input {...f} {...register('firstName')} maxLength={100} autoComplete="off" />}
              </FormField>
              <FormField label="Last name" error={errors.lastName?.message}>
                {(f) => <Input {...f} {...register('lastName')} maxLength={100} autoComplete="off" />}
              </FormField>
              <FormField label="Employee number" error={errors.employeeNumber?.message} hint={existing ? undefined : 'Leave empty to use the next EMP number.'}>
                {(f) => <Input {...f} {...register('employeeNumber')} maxLength={30} autoComplete="off" placeholder={existing ? undefined : 'Automatic'} />}
              </FormField>
              <FormField label="Email" error={errors.email?.message}>
                {(f) => <Input {...f} {...register('email')} type="email" maxLength={254} autoComplete="off" />}
              </FormField>
              <FormField label="Phone" error={errors.phone?.message}>
                {(f) => <Input {...f} {...register('phone')} type="tel" maxLength={20} autoComplete="off" />}
              </FormField>
              <FormField label="Department" error={errors.department?.message}>
                {(f) => <Input {...f} {...register('department')} maxLength={100} autoComplete="off" />}
              </FormField>
              <FormField label="Designation" error={errors.designation?.message}>
                {(f) => <Input {...f} {...register('designation')} maxLength={100} autoComplete="off" />}
              </FormField>
              <FormField label="Work location state" error={errors.workState?.message} hint="State where the employee works.">
                {(f) => <Controller control={control} name="workState" render={({ field }) => <StateSelect {...f} placeholder="Not set" value={field.value} onChange={(v) => { field.onChange(v ?? ''); }} />} />}
              </FormField>
              <FormField label="Date of joining" error={errors.dateOfJoining?.message}>
                {(f) => <Input {...f} {...register('dateOfJoining')} type="date" />}
              </FormField>
              <FormField label="Date of exit" error={errors.dateOfExit?.message}>
                {(f) => <Input {...f} {...register('dateOfExit')} type="date" />}
              </FormField>
              <FormField label="PAN" error={errors.pan?.message} hint="10 characters, e.g. ABCPK1234F.">
                {(f) => <Input {...f} {...register('pan')} maxLength={10} autoComplete="off" className="font-mono uppercase" />}
              </FormField>
            </FormSection>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="pt-6">
            <FormSection title="Salary bank account" description="Where salaries are paid. The account number is stored encrypted and only its last four digits are ever shown.">
              <FormField label="Account holder name" error={errors.bank?.accountHolderName?.message}>
                {(f) => <Input {...f} {...register('bank.accountHolderName')} maxLength={200} autoComplete="off" />}
              </FormField>
              <FormField label="Bank name" error={errors.bank?.bankName?.message}>
                {(f) => <Input {...f} {...register('bank.bankName')} maxLength={200} autoComplete="off" />}
              </FormField>
              <FormField label="IFSC" error={errors.bank?.ifsc?.message} hint="11 characters, e.g. HDFC0001234.">
                {(f) => <Input {...f} {...register('bank.ifsc')} maxLength={11} autoComplete="off" className="font-mono uppercase" />}
              </FormField>
              {showNumberInput ? (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <FormField
                    label={storedLast4 && replace ? 'New account number' : 'Account number'}
                    error={errors.bank?.accountNumber?.message}
                    hint="6 to 20 digits. Not shown again after saving."
                  >
                    {(f) => <Input {...f} {...register('bank.accountNumber')} inputMode="numeric" maxLength={20} autoComplete="off" className="font-mono" />}
                  </FormField>
                  {storedLast4 && replace && !removed && (
                    <Button variant="link" size="sm" className="self-start" onClick={() => { setValue('bankReplace', false, { shouldDirty: true }); setValue('bank.accountNumber', ''); }}>
                      Keep the stored number (•••• {storedLast4})
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <p className="text-[13px] font-medium text-foreground-secondary">Account number</p>
                  <p className="font-mono text-sm text-foreground">
                    <span className="sr-only">Stored, ending in </span>
                    <span aria-hidden="true">•••• </span>
                    {storedLast4}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <Button variant="link" size="sm" onClick={() => { setValue('bankReplace', true, { shouldDirty: true }); }}>
                      Replace account number
                    </Button>
                    <Button
                      variant="link"
                      size="sm"
                      onClick={() => {
                        setValue('bankRemoved', true, { shouldDirty: true });
                        setValue('bank', { accountHolderName: '', bankName: '', ifsc: '', accountNumber: '' }, { shouldDirty: true });
                      }}
                    >
                      Remove bank account
                    </Button>
                  </div>
                </div>
              )}
              {removed && storedLast4 && (
                <InlineAlert tone="info" className="md:col-span-2">
                  The stored bank account (•••• {storedLast4}) will be removed when you save, unless you enter new details.
                </InlineAlert>
              )}
            </FormSection>
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Standing monthly pay"
            description="The earnings and other deductions you pay this employee each month, as you enter them. New payroll runs start from these; you can change them in each run. Totals are a preview before PF, ESI, professional tax and TDS."
          />
          <CardBody className="space-y-4">
            <InlineAlert tone="info">
              Do not enter PF, ESI, professional tax or TDS here as deductions. When they are switched on in Payroll settings, payroll runs add them from your organisation's rates. Tick “Counts toward PF wages” on the earnings your PF is worked out on.
            </InlineAlert>
            <PayComponentsEditor control={control} register={register} name="salaryComponents" errors={errors} label="Standing pay" showPfWage previewLabel="Before statutory deductions" />
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Statutory deductions"
            description="Which statutory deductions apply to this employee. They are used only when switched on in Payroll settings, with the rates, ceilings and slabs your organisation entered. Professional tax uses the work location state."
          />
          <CardBody className="space-y-5">
            <InlineAlert tone="warning" title="Not verified as compliant">
              CORREM BOOKS does not decide whether PF, ESI or professional tax applies to an employee, and does not verify the amounts. Check with your payroll adviser.
              {can('payroll', 'view') && (
                <>
                  {' '}
                  <Link to="/employees/payroll/settings" className="font-medium text-accent hover:underline">Open Payroll settings</Link>
                </>
              )}
            </InlineAlert>
            <FormSection title="Provident fund">
              <div className="flex items-center gap-2 md:col-span-2">
                <Controller control={control} name="pfApplicable" render={({ field }) => <Checkbox id="employee-pf-applicable" checked={field.value} onCheckedChange={(v) => { field.onChange(v); }} />} />
                <Label htmlFor="employee-pf-applicable">PF applies to this employee</Label>
              </div>
              <FormField label="UAN" error={errors.uan?.message} hint="Universal account number, 12 digits. Optional.">
                {(f) => <Input {...f} {...register('uan')} inputMode="numeric" maxLength={12} autoComplete="off" className="font-mono" />}
              </FormField>
            </FormSection>
            <FormSection title="Employees' State Insurance">
              <div className="flex items-center gap-2 md:col-span-2">
                <Controller control={control} name="esiApplicable" render={({ field }) => <Checkbox id="employee-esi-applicable" checked={field.value} onCheckedChange={(v) => { field.onChange(v); }} />} />
                <Label htmlFor="employee-esi-applicable">ESI applies to this employee</Label>
              </div>
              <FormField label="ESI number" error={errors.esiNumber?.message} hint="10 to 17 digits. Optional.">
                {(f) => <Input {...f} {...register('esiNumber')} inputMode="numeric" maxLength={17} autoComplete="off" className="font-mono" />}
              </FormField>
            </FormSection>
            <FormSection title="Professional tax and TDS">
              <div className="flex items-center gap-2 md:col-span-2">
                <Controller control={control} name="ptApplicable" render={({ field }) => <Checkbox id="employee-pt-applicable" checked={field.value} onCheckedChange={(v) => { field.onChange(v); }} />} />
                <Label htmlFor="employee-pt-applicable">Professional tax applies to this employee (slab of the work location state)</Label>
              </div>
              <FormField label="Monthly TDS on salary" error={errors.monthlyTds?.message} hint="The amount you have worked out with your tax adviser. CORREM BOOKS does not calculate income tax. Leave empty for none.">
                {(f) => <Input {...f} {...register('monthlyTds')} inputMode="decimal" maxLength={20} autoComplete="off" className="text-right font-mono" />}
              </FormField>
            </FormSection>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="pt-6">
            <FormField label="Notes" error={errors.notes?.message} hint="For internal use.">
              {(f) => <Textarea {...f} {...register('notes')} rows={3} maxLength={2000} />}
            </FormField>
          </CardBody>
        </Card>

        <FormActions>
          <Button type="submit" loading={save.isPending}>
            {existing ? 'Save changes' : 'Save employee'}
          </Button>
          <Button variant="outline" asChild>
            <Link to={existing ? `/employees/${existing.id}` : '/employees'}>Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}
