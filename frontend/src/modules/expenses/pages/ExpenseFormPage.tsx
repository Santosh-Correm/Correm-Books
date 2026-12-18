import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm, useWatch, type Path } from 'react-hook-form';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { CustomerSelect, StateSelect, useOrganisationSettings, useTaxRates, VendorSelect } from '@/components/forms/entity-selects';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RefreshIcon } from '@/constants/icons';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { dec } from '@/utils/money';
import { supplyTypeOf } from '@/utils/tax-preview';
import { accountName, EDITABLE_STATUSES, expenseApi, expenseKeys, SUPPLIER_MAY_CHARGE_GST, useAccountsById, useAllTaxRates, useCustomer, useVendor, type Expense } from '../api';
import { PaymentAccountSelect } from '../components/account-selects';
import { emptyExpenseForm, expenseFormSchema, expenseToForm, formToBody, RULE_FIELDS, type ExpenseFormValues } from '../components/expense-form-model';
import { ExpenseLinesEditor } from '../components/expense-lines-editor';

/** Record or edit an expense (Zoho's "Record expense"): who paid, category lines, GST, vendor and customer. */
export default function ExpenseFormPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { can } = useSession();
  const existing = useQuery({ queryKey: expenseKeys.one(id ?? ''), queryFn: ({ signal }) => expenseApi.get(id ?? '', signal), enabled: !!id });
  const accounts = useAccountsById();
  const preVendorId = id ? null : params.get('vendorId');
  const preCustomerId = id ? null : params.get('customerId');
  const preVendor = useVendor(preVendorId);
  const preCustomer = useCustomer(preCustomerId);

  const waitAccounts = !!id && can('accounting', 'view') && accounts.isPending;
  const waitParties = (!!preVendorId && can('vendors', 'view') && preVendor.isPending) || (!!preCustomerId && can('customers', 'view') && preCustomer.isPending);
  if ((id && existing.isPending) || waitAccounts || waitParties) return <PageLoader />;
  if (id && existing.error) return <PageContainer><ErrorState error={existing.error} onRetry={() => void existing.refetch()} /></PageContainer>;
  const e = existing.data;
  if (e && !EDITABLE_STATUSES.has(e.status)) {
    return (
      <PageContainer width="form">
        <PageHeader title={`Edit ${e.expenseNumber}`} breadcrumbs={[{ label: 'Expenses', to: '/expenses' }, { label: e.expenseNumber, to: `/expenses/${e.id}` }, { label: 'Edit' }]} status={<StatusBadge status={e.status} />} />
        <InlineAlert tone="info" title="This expense can no longer be edited">
          Only draft and rejected expenses can be edited. This one is {e.status}.{' '}
          {e.status === 'approved' && 'An approved expense is posted to the ledger; void it and record a new one to change it.'}
          {e.status === 'submitted' && 'Ask an approver to reject it, then edit and submit it again.'}
        </InlineAlert>
        <div className="mt-4">
          <Button variant="outline" asChild>
            <Link to={`/expenses/${e.id}`}>Back to the expense</Link>
          </Button>
        </div>
      </PageContainer>
    );
  }
  const label = (accId: string | null) => (accId ? accountName(accounts.data?.get(accId)) : undefined);
  const defaults = e
    ? expenseToForm(e, label)
    : emptyExpenseForm({
        vendorId: preVendorId && (preVendor.data?.status === 'active' || !can('vendors', 'view')) ? preVendorId : null,
        vendorLabel: preVendor.data?.displayName,
        customerId: preCustomerId && (preCustomer.data?.status === 'active' || !can('customers', 'view')) ? preCustomerId : null,
        customerLabel: preCustomer.data?.displayName,
      });
  return <ExpenseForm key={e ? `${e.id}-${String(e.version)}` : 'new'} existing={e} defaults={defaults} />;
}

function ExpenseForm({ existing, defaults }: { existing: Expense | undefined; defaults: ExpenseFormValues }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useSession();
  const form = useForm<ExpenseFormValues>({ resolver: zodResolver(expenseFormSchema), defaultValues: defaults, mode: 'onTouched' });
  const { register, control, handleSubmit, setValue, setError, formState } = form;
  const { errors, isDirty } = formState;
  const [formError, setFormError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [paidBy, vendorId, vendorLabel, customerId, customerLabel, paidThroughLabel, sourceOfSupply, taxInclusive, lines] = useWatch({
    control,
    name: ['paidBy', 'vendorId', 'vendorLabel', 'customerId', 'customerLabel', 'paidThroughLabel', 'sourceOfSupply', 'taxInclusive', 'lines'],
  });

  // GST preview inputs: the organisation's state, the vendor's source of supply and the rates' percentages.
  const settings = useOrganisationSettings();
  const vendor = useVendor(vendorId);
  const activeRates = useTaxRates();
  const allRates = useAllTaxRates();
  const percentOf = (rateId: string | null) => (rateId ? ((allRates.data ?? activeRates.data)?.find((r) => r.id === rateId)?.ratePercent ?? null) : null);
  const orgState = settings.data?.stateCode ?? null;
  const effectiveSource = sourceOfSupply || vendor.data?.sourceOfSupply || orgState;
  const supplyType = supplyTypeOf(effectiveSource, orgState);
  const taxed = lines.some((l) => !!l.taxRateId);
  const charged = lines.some((l) => { const p = percentOf(l.taxRateId); return p !== null && dec(p).gt(0); });
  const vendorCannotCharge = !!vendor.data && !SUPPLIER_MAY_CHARGE_GST.has(vendor.data.gstTreatment) && charged;
  const notClaimable = !!settings.data && charged && (!settings.data.gstRegistered || settings.data.compositionScheme);

  const save = useMutation({
    mutationFn: async ({ v, submit }: { v: ExpenseFormValues; submit: boolean }) => {
      const body = formToBody(v);
      const saved = existing ? await expenseApi.update(existing.id, { ...body, version: existing.version }) : await expenseApi.create(body);
      qc.setQueryData(expenseKeys.one(saved.id), saved);
      if (!submit) return { saved, submitted: false, submitError: null };
      try {
        const submitted = await expenseApi.submit(saved.id, saved.version);
        return { saved: submitted, submitted: true, submitError: null };
      } catch (err) {
        // Saved, but not submitted: say so and show the saved draft.
        return { saved, submitted: false, submitError: err };
      }
    },
    onSuccess: ({ saved, submitted, submitError }) => {
      qc.setQueryData(expenseKeys.one(saved.id), saved);
      void qc.invalidateQueries({ queryKey: ['expenses', 'list'] });
      if (submitError) notify.error(submitError, `${saved.expenseNumber} was saved as a draft but not submitted`);
      else notify.success(submitted ? 'Expense saved and submitted for approval' : existing ? 'Expense updated' : 'Expense saved as draft', saved.expenseNumber);
      void navigate(`/expenses/${saved.id}`, { state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      let attached = applyServerErrors(err, setError);
      const ruleField = e.rule ? RULE_FIELDS[e.rule] : undefined;
      if (ruleField) { setError(ruleField as Path<ExpenseFormValues>, { type: 'server', message: e.message }); attached++; }
      else if (e.rule?.startsWith('account_')) {
        // "Paid through: …" or "Line 2: …" (account.service requireUsable).
        const line = /^Line (\d+):/.exec(e.message);
        if (line) { setError(`lines.${String(Number(line[1]) - 1)}.accountId` as Path<ExpenseFormValues>, { type: 'server', message: e.message }); attached++; }
        else if (e.message.startsWith('Paid through')) { setError('paidThroughAccountId', { type: 'server', message: e.message }); attached++; }
      }
      setConflict(e.code === 'CONCURRENT_UPDATE' || e.code === 'INVALID_STATE_TRANSITION');
      if (e.code === 'CONCURRENT_UPDATE') setFormError('Someone else changed this expense while you were editing. Reload it to see their changes, then make yours again.');
      else if (e.code === 'INVALID_STATE_TRANSITION') setFormError(`${e.message} Reload the expense to see its current status.`);
      else if (attached === 0) setFormError(e.message);
      else setFormError('Some details need attention. They are marked below.');
    },
  });

  const submitWith = (submit: boolean) =>
    handleSubmit(
      (v) => { setFormError(null); save.mutate({ v, submit }); },
      () => { setFormError('Some details need attention. They are marked below.'); },
    );
  const title = existing ? `Edit ${existing.expenseNumber}` : 'Record expense';
  const accountsDisabled = !can('accounting', 'view');

  return (
    <PageContainer width="wide">
      <PageHeader
        title={title}
        status={existing ? <StatusBadge status={existing.status} /> : undefined}
        breadcrumbs={[{ label: 'Expenses', to: '/expenses' }, ...(existing ? [{ label: existing.expenseNumber, to: `/expenses/${existing.id}` }] : []), { label: existing ? 'Edit' : 'New' }]}
      />
      <UnsavedChangesGuard when={isDirty} />
      <form onSubmit={(ev) => void submitWith(false)(ev)} noValidate className="space-y-6">
        {formError && (
          <InlineAlert tone="danger" title="Not saved">
            {formError}
            {conflict && existing && (
              <div className="mt-2">
                <Button size="sm" variant="secondary" icon={<RefreshIcon />} onClick={() => void qc.invalidateQueries({ queryKey: expenseKeys.one(existing.id) })}>
                  Reload the latest version
                </Button>
              </div>
            )}
          </InlineAlert>
        )}
        {existing?.status === 'rejected' && (
          <InlineAlert tone="warning" title="Rejected">
            {existing.rejectionReason ? `Reason: ${existing.rejectionReason}. ` : ''}Saving your changes returns the expense to draft; submit it again for approval.
          </InlineAlert>
        )}
        {(accountsDisabled || !can('gst', 'view')) && (
          <InlineAlert tone="warning" title="Some choices are not available to your role">
            {accountsDisabled && 'Choosing the category and the paid-through account needs permission to view Accounting, which your role does not have, so this expense cannot be saved by you. '}
            {!can('gst', 'view') && 'Choosing a GST rate needs permission to view GST.'}
          </InlineAlert>
        )}

        <Card>
          <CardBody className="space-y-6 pt-6">
            <FormSection title="Expense details">
              <FormField label="Date" required error={errors.expenseDate?.message}>
                {(f) => <Input {...f} {...register('expenseDate')} type="date" />}
              </FormField>
              <FormField label="Reference" error={errors.reference?.message} hint="Receipt or invoice number from the supplier.">
                {(f) => <Input {...f} {...register('reference')} maxLength={100} autoComplete="off" />}
              </FormField>
              <fieldset className="md:col-span-2">
                <legend className="mb-2 text-[13px] font-medium text-foreground-secondary">Paid by</legend>
                <div className="flex flex-wrap items-center gap-6">
                  {(['company', 'employee'] as const).map((p) => (
                    <label key={p} className="flex items-center gap-2 text-sm text-foreground">
                      <input type="radio" value={p} {...register('paidBy')} className="size-4 accent-[var(--accent)]" />
                      {p === 'company' ? 'The company (bank, cash or card)' : 'An employee (to be reimbursed)'}
                    </label>
                  ))}
                </div>
              </fieldset>
              {paidBy === 'company' ? (
                <FormField label="Paid through" required error={errors.paidThroughAccountId?.message} hint="The bank, cash or credit card account the money left.">
                  {(f) => (
                    <Controller
                      control={control}
                      name="paidThroughAccountId"
                      render={({ field }) => (
                        <PaymentAccountSelect
                          {...f}
                          disabled={accountsDisabled}
                          value={field.value}
                          selectedLabel={paidThroughLabel}
                          onChange={(v, o) => { field.onChange(v); setValue('paidThroughLabel', o?.label); }}
                        />
                      )}
                    />
                  )}
                </FormField>
              ) : (
                <FormField label="Employee name" required error={errors.employeeName?.message} hint="Who paid personally; reimbursed after approval.">
                  {(f) => <Input {...f} {...register('employeeName')} maxLength={200} autoComplete="off" />}
                </FormField>
              )}
            </FormSection>
          </CardBody>
        </Card>

        <Card>
          <CardBody className="space-y-6 pt-6">
            <FormSection title="Vendor, customer and GST">
              <FormField label="Vendor" error={errors.vendorId?.message} hint="Optional. Their source of supply decides CGST + SGST or IGST.">
                {(f) => (
                  <Controller
                    control={control}
                    name="vendorId"
                    render={({ field }) => (
                      <VendorSelect {...f} clearable value={field.value} selectedLabel={vendorLabel} onChange={(v, o) => { field.onChange(v); setValue('vendorLabel', o?.label); }} />
                    )}
                  />
                )}
              </FormField>
              <FormField
                label="Source of supply"
                error={errors.sourceOfSupply?.message}
                hint={`Leave empty to use ${vendor.data?.sourceOfSupply ? "the vendor's state" : "your business's state"}${effectiveSource ? ` (${effectiveSource})` : ''}.`}
              >
                {(f) => (
                  <Controller control={control} name="sourceOfSupply" render={({ field }) => <StateSelect {...f} placeholder="Default" value={field.value} onChange={(v) => { field.onChange(v ?? ''); }} />} />
                )}
              </FormField>
              <FormField label="Customer" error={errors.customerId?.message} hint="Optional. The customer this expense was incurred for.">
                {(f) => (
                  <Controller
                    control={control}
                    name="customerId"
                    render={({ field }) => (
                      <CustomerSelect
                        {...f}
                        clearable
                        value={field.value}
                        selectedLabel={customerLabel}
                        onChange={(v, o) => {
                          field.onChange(v);
                          setValue('customerLabel', o?.label);
                          if (!v) setValue('billable', false, { shouldValidate: true });
                        }}
                      />
                    )}
                  />
                )}
              </FormField>
              <div className="flex flex-col justify-end gap-1.5 pb-1">
                <Controller
                  control={control}
                  name="billable"
                  render={({ field }) => (
                    <div className="flex items-center gap-2">
                      <Checkbox id="expense-billable" checked={field.value} disabled={!customerId} onCheckedChange={(v) => { field.onChange(v); }} />
                      <Label htmlFor="expense-billable" className="text-sm text-foreground">Billable to the customer</Label>
                    </div>
                  )}
                />
                <p className="text-xs text-muted-foreground">{customerId ? 'Marks the expense to be billed on to the customer.' : 'Choose a customer to mark it billable.'}</p>
              </div>
              <FormField label="Amounts are" hint="Whether the amounts you enter already include GST.">
                {(f) => (
                  <Controller
                    control={control}
                    name="taxInclusive"
                    render={({ field }) => (
                      <NativeSelect {...f} value={field.value ? 'inclusive' : 'exclusive'} onChange={(ev) => { field.onChange(ev.target.value === 'inclusive'); }}>
                        <option value="exclusive">Tax exclusive</option>
                        <option value="inclusive">Tax inclusive</option>
                      </NativeSelect>
                    )}
                  />
                )}
              </FormField>
            </FormSection>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Lines" description="One line per category. GST is calculated by CORREM BOOKS when you save; the totals here are a preview." />
          <CardBody className="space-y-4">
            {taxed && settings.data && !orgState && (
              <InlineAlert tone="warning" title="Your business state is not set">
                GST cannot be worked out until your business state is set in Settings; saving with a GST rate will be refused. Choose “No GST” or set the state first.
              </InlineAlert>
            )}
            {vendorCannotCharge && (
              <InlineAlert tone="warning" title="This vendor cannot charge GST">
                {vendor.data.displayName} is not registered for regular GST, so CORREM BOOKS will refuse GST rates above 0% on this expense.
              </InlineAlert>
            )}
            {notClaimable && !vendorCannotCharge && (
              <InlineAlert tone="info">
                Your business is not registered for regular GST, so the GST on this expense is not claimed as input tax; it is added to the expense cost when the expense is approved.
              </InlineAlert>
            )}
            <ExpenseLinesEditor control={control} register={register} setValue={setValue} errors={errors} supplyType={supplyType} taxInclusive={taxInclusive} percentOf={percentOf} accountsDisabled={accountsDisabled} />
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
          <Button type="submit" loading={save.isPending && !save.variables.submit} disabled={save.isPending}>
            {existing ? 'Save changes' : 'Save as draft'}
          </Button>
          {can('expenses', 'create') && (
            <Button variant="secondary" loading={save.isPending && save.variables.submit} disabled={save.isPending} onClick={() => void submitWith(true)()}>
              Save and submit
            </Button>
          )}
          <Button variant="outline" asChild>
            <Link to={existing ? `/expenses/${existing.id}` : '/expenses'}>Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}
