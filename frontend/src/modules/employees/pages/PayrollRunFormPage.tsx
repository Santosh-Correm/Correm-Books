import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { listErrorMessage } from '@/components/forms/list-error';
import { applyServerErrors } from '@/components/forms/server-errors';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { AddIcon, CopyIcon, DeleteIcon, EmployeesIcon, RefreshIcon } from '@/constants/icons';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { formatDate } from '@/utils/dates';
import { accountLabel, canEditRun, isStatutory, payrollApi, payrollKeys, STATUTORY_LABELS, type PayrollAccountOption, type PayrollDefaults, type PayrollRun } from '../api';
import { PayComponentsEditor } from '../components/pay-components-editor';
import { previewPay, previewTotals } from '../components/pay-model';
import { addActiveEmployees, copyFromRun, emptyPayrollForm, lineFor, payrollFormSchema, payrollFormToBody, runToForm, type PayrollFormValues } from '../components/payroll-form-model';
import { applyRuleField, ManualPayrollNotice, StatutoryNotice } from '../components/shared';

/** New payroll run, or edit a draft one: period, accounts, and the pay of each employee as entered. */
export default function PayrollRunFormPage() {
  const { id } = useParams();
  const existing = useQuery({ queryKey: payrollKeys.one(id ?? ''), queryFn: ({ signal }) => payrollApi.get(id ?? '', signal), enabled: !!id });
  const defaults = useQuery({ queryKey: payrollKeys.defaults, queryFn: ({ signal }) => payrollApi.defaults(signal) });
  if ((id && existing.isPending) || defaults.isPending) return <PageLoader />;
  if (id && existing.error) return <PageContainer><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></PageContainer>;
  if (defaults.error) return <PageContainer><ErrorState error={defaults.error} onRetry={() => void defaults.refetch()} /></PageContainer>;
  const r = existing.data;
  if (r && !canEditRun(r.status)) {
    return (
      <PageContainer width="narrow">
        <PageHeader title={`Edit ${r.payrollNumber}`} status={<StatusBadge status={r.status} />} breadcrumbs={[{ label: 'Payroll', to: '/employees/payroll' }, { label: r.payrollNumber, to: `/employees/payroll/${r.id}` }, { label: 'Edit' }]} />
        <InlineAlert tone="info" title="This run can no longer be edited">
          Only draft runs can be edited. {r.payrollNumber} is {r.status}; void it and create a new run to change its figures.{' '}
          <Link to={`/employees/payroll/${r.id}`} className="font-medium text-accent underline">Open {r.payrollNumber}</Link>
        </InlineAlert>
      </PageContainer>
    );
  }
  return (
    <PayrollRunForm
      key={r ? `${r.id}-${String(r.version)}` : 'new'}
      existing={r}
      defaults={defaults.data}
      refreshing={defaults.isFetching}
      onRefreshDefaults={() => void defaults.refetch()}
    />
  );
}

type Option = { id: string; label: string };

/** The accounts a select offers, plus the one already chosen if it is no longer offered (so it is not silently replaced). */
function optionsOf(list: readonly PayrollAccountOption[], current: { id: string; name: string; code: string | null } | null | undefined): Option[] {
  const opts = list.map((a) => ({ id: a.id, label: accountLabel(a) }));
  if (current && !opts.some((o) => o.id === current.id)) opts.push({ id: current.id, label: `${accountLabel(current)} (no longer usable)` });
  return opts;
}

function PayrollRunForm({ existing, defaults, refreshing, onRefreshDefaults }: { existing: PayrollRun | undefined; defaults: PayrollDefaults; refreshing: boolean; onRefreshDefaults: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useSession();
  const form = useForm<PayrollFormValues>({
    resolver: zodResolver(payrollFormSchema),
    defaultValues: existing ? runToForm(existing) : emptyPayrollForm(new Date(), defaults),
    mode: 'onTouched',
  });
  const { register, control, handleSubmit, setValue, getValues, setError, clearErrors, formState } = form;
  const { errors, isDirty } = formState;
  const lineArray = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const [formError, setFormError] = useState<{ message: string; run?: { id: string; number: string } } | null>(null);
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [copyCandidate, setCopyCandidate] = useState<PayrollRun | null>(null);
  const [copying, setCopying] = useState(false);
  const [addId, setAddId] = useState('');

  const expenseOptions = optionsOf(defaults.accounts.expense, existing?.expenseAccount);
  const payableOptions = optionsOf(defaults.accounts.liability, existing?.payableAccount);
  const deductionOptions = optionsOf(defaults.accounts.liability, existing?.deductionsAccount);
  const noLiability = defaults.accounts.liability.length === 0;
  const onRun = new Set(lines.map((l) => l.employeeId));
  const available = defaults.employees.filter((e) => !onRun.has(e.id));
  const totals = previewTotals(lines.map((l) => previewPay(l.components)));
  const linesError = listErrorMessage(errors.lines);
  const statutory = defaults.statutory;
  // The PF-wage column is offered while PF is on, or while a row still carries the flag (so it can be cleared).
  const showPfWage = statutory.pfEnabled || lines.some((l) => l.components.some((c) => c.pfWage));
  /** The statutory rows saved with the draft for this employee (recalculated on every save). */
  const savedStatutory = (employeeId: string) => existing?.lines.find((l) => l.employee.id === employeeId)?.components.filter(isStatutory) ?? [];

  const save = useMutation({
    mutationFn: (v: PayrollFormValues) =>
      existing ? payrollApi.update(existing.id, { ...payrollFormToBody(v), version: existing.version }) : payrollApi.create(payrollFormToBody(v)),
    onSuccess: (saved) => {
      qc.setQueryData(payrollKeys.one(saved.id), saved);
      void qc.invalidateQueries({ queryKey: ['payroll-runs', 'list'] });
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'employees' && q.queryKey[2] === 'payroll-history' });
      notify.success(existing ? 'Payroll run updated' : 'Payroll run saved as draft', `${saved.payrollNumber} · ${String(saved.employeeCount)} employee(s)`);
      void navigate(`/employees/payroll/${saved.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      let attached = applyServerErrors(err, setError);
      // "lines.3" (net pay negative) belongs to that employee's components; other fields map as they are.
      if (applyRuleField(err, setError, {}, (p) => (/^lines\.\d+$/.test(p) ? `${p}.components` : p))) attached++;
      setConflict(e.code === 'CONCURRENT_UPDATE');
      const d = e.details as { payrollRunId?: unknown; payrollNumber?: unknown } | null | undefined;
      const run = e.rule === 'payroll_period_overlap' && typeof d?.payrollRunId === 'string' && typeof d.payrollNumber === 'string' ? { id: d.payrollRunId, number: d.payrollNumber } : undefined;
      if (e.code === 'CONCURRENT_UPDATE') setFormError({ message: 'Someone else changed this run while you were editing. Reload it to see their changes, then make yours again.' });
      else if (attached === 0) setFormError({ message: e.message, ...(run ? { run } : {}) });
      else setFormError({ message: e.rule ? e.message : 'Some details need attention. They are marked below.' });
    },
  });

  const onSubmit = handleSubmit(
    (v) => { setFormError(null); save.mutate(v); },
    () => { setFormError({ message: 'Some details need attention. They are marked below.' }); },
  );

  const addEmployee = () => {
    const e = defaults.employees.find((x) => x.id === addId);
    if (!e) return;
    lineArray.append(lineFor(e));
    clearErrors('lines');
    setAddId('');
  };

  const loadActive = () => {
    const current = getValues('lines');
    const { lines: next, added } = addActiveEmployees(current, defaults.employees);
    if (added === 0) {
      setNotice(defaults.employees.length === 0 ? 'There are no active employees. Add employees first.' : 'Every active employee is already on this run.');
      return;
    }
    lineArray.append(next.slice(current.length));
    clearErrors('lines');
    setNotice(`Added ${String(added)} active employee${added === 1 ? '' : 's'} with their standing monthly pay. Check every figure before saving.`);
  };

  const applyCopy = (prev: PayrollRun) => {
    const { values, skipped } = copyFromRun(prev, defaults.employees);
    const opts = { shouldDirty: true } as const;
    setValue('periodStart', values.periodStart, opts);
    setValue('periodEnd', values.periodEnd, opts);
    setValue('payDate', values.payDate, opts);
    // Accounts are copied only when they can still be chosen.
    if (defaults.accounts.expense.some((a) => a.id === values.expenseAccountId)) setValue('expenseAccountId', values.expenseAccountId, opts);
    if (defaults.accounts.liability.some((a) => a.id === values.payableAccountId)) setValue('payableAccountId', values.payableAccountId, opts);
    if (values.deductionsAccountId === '' || defaults.accounts.liability.some((a) => a.id === values.deductionsAccountId)) setValue('deductionsAccountId', values.deductionsAccountId, opts);
    lineArray.replace(values.lines);
    clearErrors();
    setCopyCandidate(null);
    const n = values.lines.length;
    setNotice(
      `Copied ${String(n)} employee${n === 1 ? '' : 's'} and their figures from ${prev.payrollNumber} (${formatDate(prev.periodStart)} – ${formatDate(prev.periodEnd)}). ` +
        (skipped > 0 ? `${String(skipped)} employee${skipped === 1 ? ' is' : 's are'} no longer active and ${skipped === 1 ? 'was' : 'were'} left out. ` : '') +
        'The period and pay date moved on by a month. Check every figure before saving.',
    );
  };

  const copyLast = async () => {
    setCopying(true);
    try {
      const prev = await qc.query({ queryKey: payrollKeys.latest, queryFn: ({ signal }) => payrollApi.latestPosted(signal), staleTime: 0 });
      if (!prev) { setNotice('There is no approved or paid payroll run to copy yet.'); return; }
      if (getValues('lines').length > 0) setCopyCandidate(prev);
      else applyCopy(prev);
    } catch (err) {
      notify.error(err, 'Could not load the last payroll run');
    } finally {
      setCopying(false);
    }
  };

  const title = existing ? `Edit ${existing.payrollNumber}` : 'New payroll run';
  const accountsHelp = can('accounting', 'view') ? (
    <Link to="/accounting/chart-of-accounts" className="font-medium text-accent underline">Open the Chart of accounts</Link>
  ) : (
    'Ask someone who manages the Chart of accounts to add it.'
  );

  return (
    <PageContainer>
      <PageHeader
        title={title}
        status={existing ? <StatusBadge status={existing.status} /> : undefined}
        breadcrumbs={[{ label: 'Payroll', to: '/employees/payroll' }, ...(existing ? [{ label: existing.payrollNumber, to: `/employees/payroll/${existing.id}` }] : []), { label: existing ? 'Edit' : 'New' }]}
      />
      <UnsavedChangesGuard when={isDirty} />
      <form onSubmit={(ev) => void onSubmit(ev)} noValidate className="space-y-6">
        <ManualPayrollNotice />
        {statutory.anyEnabled && (
          <StatutoryNotice>
            <p className="mt-1">
              {[statutory.pfEnabled && 'PF', statutory.esiEnabled && 'ESI', statutory.ptEnabled && 'professional tax', statutory.tdsEnabled && 'TDS'].filter(Boolean).join(', ')} are switched on: they are worked out when you save, from the rates in
              {' '}
              {can('payroll', 'view') ? <Link to="/employees/payroll/settings" className="font-medium text-accent underline">Payroll settings</Link> : 'Payroll settings'}
              , for the employees they apply to. Do not type them in as deductions. The totals below are before them.
            </p>
          </StatutoryNotice>
        )}
        {formError && (
          <InlineAlert tone="danger" title="Not saved">
            {formError.message}
            {formError.run && (
              <>
                {' '}
                <Link to={`/employees/payroll/${formError.run.id}`} className="font-medium underline">Open {formError.run.number}</Link>
              </>
            )}
            {conflict && existing && (
              <div className="mt-2">
                <Button size="sm" variant="secondary" icon={<RefreshIcon />} onClick={() => void qc.invalidateQueries({ queryKey: payrollKeys.one(existing.id) })}>
                  Reload the latest version
                </Button>
              </div>
            )}
          </InlineAlert>
        )}

        <Card>
          <CardBody className="pt-6">
            <FormSection title="Pay period" description="The period the pay is for and the date it is due. Approving posts the run on the pay date.">
              <FormField label="Period start" required error={errors.periodStart?.message}>
                {(f) => <Input {...f} {...register('periodStart')} type="date" />}
              </FormField>
              <FormField label="Period end" required error={errors.periodEnd?.message}>
                {(f) => <Input {...f} {...register('periodEnd')} type="date" />}
              </FormField>
              <FormField label="Pay date" required error={errors.payDate?.message}>
                {(f) => <Input {...f} {...register('payDate')} type="date" />}
              </FormField>
            </FormSection>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="space-y-4 pt-6">
            <FormSection
              title="Accounts"
              description={
                statutory.anyEnabled
                  ? 'Approving debits gross pay to the expense account, credits net pay owed to the payable account and other deductions to the deductions account. PF, ESI, professional tax, TDS and employer contributions use the accounts in Payroll settings.'
                  : 'Approving debits gross pay to the expense account, credits net pay owed to the payable account and deductions withheld to the deductions account.'
              }
            >
              <FormField label="Salary expense account" required error={errors.expenseAccountId?.message} hint="An expense account, e.g. Salaries and Employee Wages.">
                {(f) => (
                  <NativeSelect {...f} {...register('expenseAccountId')}>
                    <option value="">Choose an account</option>
                    {expenseOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </NativeSelect>
                )}
              </FormField>
              <FormField label="Net pay payable account" required error={errors.payableAccountId?.message} hint="A liability account for net pay owed to employees, e.g. Salaries Payable.">
                {(f) => (
                  <NativeSelect {...f} {...register('payableAccountId')}>
                    <option value="">Choose an account</option>
                    {payableOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </NativeSelect>
                )}
              </FormField>
              <FormField label="Deductions payable account" error={errors.deductionsAccountId?.message} hint="Needed when any deduction is typed in (not for PF, ESI, professional tax or TDS); a separate liability account, e.g. Payroll Deductions Payable.">
                {(f) => (
                  <NativeSelect {...f} {...register('deductionsAccountId')}>
                    <option value="">None (no deductions)</option>
                    {deductionOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </NativeSelect>
                )}
              </FormField>
            </FormSection>
            {noLiability && (
              <InlineAlert tone="warning" title="No liability account for payroll yet">
                <p>
                  A run needs a liability account for the net pay it owes employees (and another for any deductions you withhold). Your chart of accounts has none that fits, and
                  CORREM BOOKS does not create accounts for you. In the Chart of accounts choose <strong>New account</strong>, pick the type <strong>Other current liability</strong> and name it,
                  for example &ldquo;Salaries Payable&rdquo; (and &ldquo;Payroll Deductions Payable&rdquo; if you withhold deductions). Then refresh the accounts here.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {accountsHelp}
                  <Button size="sm" variant="secondary" icon={<RefreshIcon />} loading={refreshing} onClick={onRefreshDefaults}>
                    Refresh accounts
                  </Button>
                </div>
              </InlineAlert>
            )}
            {defaults.accounts.expense.length === 0 && (
              <InlineAlert tone="warning" title="No expense account available">
                Add an expense account for salaries in the Chart of accounts, then refresh the accounts here. {accountsHelp}
              </InlineAlert>
            )}
          </CardBody>
        </Card>

        <Card>
          <CardHeader
            title="Employees and pay"
            description={
              statutory.anyEnabled
                ? "Enter each employee's earnings and other deductions for this period. The totals are plain sums of what you enter; statutory deductions are added when you save."
                : "Enter each employee's earnings and deductions for this period. The totals are plain sums of what you enter."
            }
            action={<span className="text-sm text-muted-foreground tabular">{lines.length} on this run</span>}
          />
          <CardBody className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <Button variant="secondary" icon={<EmployeesIcon />} onClick={loadActive}>
                Load active employees
              </Button>
              {!existing && (
                <Button variant="secondary" icon={<CopyIcon />} loading={copying} onClick={() => void copyLast()}>
                  Copy from the last run
                </Button>
              )}
              <div className="flex flex-wrap items-end gap-2">
                <FormField label="Add employee" className="w-72 max-w-full">
                  {(f) => (
                    <NativeSelect {...f} value={addId} onChange={(ev) => { setAddId(ev.target.value); }} disabled={available.length === 0}>
                      <option value="">{available.length === 0 ? 'No more active employees' : 'Choose an employee'}</option>
                      {available.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.displayName} ({e.employeeNumber})
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
                <Button variant="outline" icon={<AddIcon />} disabled={!addId} onClick={addEmployee}>
                  Add to run
                </Button>
              </div>
            </div>
            {defaults.employees.length === 0 && (
              <InlineAlert tone="info" title="No active employees">
                Payroll runs are for active employees. <Link to="/employees/new" className="font-medium text-accent underline">Add an employee</Link> first.
              </InlineAlert>
            )}
            {notice && (
              <InlineAlert tone="info">
                <span role="status">{notice}</span>
              </InlineAlert>
            )}
            {linesError && <InlineAlert tone="danger">{linesError}</InlineAlert>}

            {lineArray.fields.map((field, i) => {
              const line = lines[i];
              const name = line?.employeeName ?? field.employeeName;
              const number = line?.employeeNumber ?? field.employeeNumber;
              const employeeError = errors.lines?.[i]?.employeeId?.message;
              const headingId = `payroll-line-${field.id}`;
              return (
                <section key={field.id} aria-labelledby={headingId} className="rounded-lg border border-border p-4">
                  <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 id={headingId} className="text-sm font-semibold text-foreground">
                        {name} <span className="font-normal text-muted-foreground">· {number}</span>
                      </h3>
                      {employeeError && <p className="mt-1 text-xs font-medium text-danger">{employeeError}</p>}
                    </div>
                    <Button variant="ghost" size="sm" icon={<DeleteIcon />} onClick={() => { lineArray.remove(i); }}>
                      Remove<span className="sr-only">{` ${name} from this run`}</span>
                    </Button>
                  </div>
                  <PayComponentsEditor
                    control={control}
                    register={register}
                    name={`lines.${String(i)}.components`}
                    errors={errors}
                    label={name}
                    allowEmpty={false}
                    showPfWage={showPfWage}
                    {...(statutory.anyEnabled ? { previewLabel: 'Before statutory deductions' } : {})}
                  />
                  {line && savedStatutory(line.employeeId).length > 0 && (
                    <div className="mt-3 rounded-md bg-surface-muted p-3 text-sm">
                      <p className="font-medium text-foreground">Statutory deductions when last saved</p>
                      <ul className="mt-1 space-y-0.5 text-muted-foreground">
                        {savedStatutory(line.employeeId).map((c) => (
                          <li key={c.position} className="flex justify-between gap-4">
                            <span>{c.statutoryCode ? STATUTORY_LABELS[c.statutoryCode] : c.name}</span>
                            <Money value={c.amount} />
                          </li>
                        ))}
                      </ul>
                      <p className="mt-1 text-xs text-muted-foreground">Worked out again from Payroll settings when you save.</p>
                    </div>
                  )}
                </section>
              );
            })}

            {lines.length > 0 && (
              <div role="group" aria-label="Run totals preview" className="border-t border-border pt-4">
                <dl className="flex flex-wrap justify-end gap-x-8 gap-y-2 text-sm">
                  <div className="flex gap-2"><dt className="text-muted-foreground">Gross pay</dt><dd className="font-medium"><Money value={totals.gross} /></dd></div>
                  <div className="flex gap-2"><dt className="text-muted-foreground">{statutory.anyEnabled ? 'Other deductions' : 'Deductions'}</dt><dd className="font-medium"><Money value={totals.deductions} /></dd></div>
                  <div className="flex gap-2"><dt className="font-medium text-foreground">{statutory.anyEnabled ? 'Net pay before statutory deductions' : 'Net pay'}</dt><dd className="font-semibold"><Money value={totals.net} /></dd></div>
                </dl>
              </div>
            )}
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
            {existing ? 'Save changes' : 'Save as draft'}
          </Button>
          <Button variant="outline" asChild>
            <Link to={existing ? `/employees/payroll/${existing.id}` : '/employees/payroll'}>Cancel</Link>
          </Button>
          <span className="ml-auto text-sm text-muted-foreground">
            {statutory.anyEnabled ? 'Net pay before statutory deductions' : 'Net pay'} <Money value={totals.net} />
          </span>
        </FormActions>
      </form>

      <ConfirmDialog
        open={copyCandidate !== null}
        onOpenChange={(o) => { if (!o) setCopyCandidate(null); }}
        title="Replace the employees on this run?"
        description={
          copyCandidate
            ? `The employees and figures you have entered will be replaced by those of ${copyCandidate.payrollNumber}, and the period will move to the one after it.`
            : ''
        }
        confirmLabel="Replace"
        onConfirm={() => { if (copyCandidate) applyCopy(copyCandidate); }}
      />
    </PageContainer>
  );
}
