import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useFieldArray, useForm, useWatch, type Control, type FieldErrors, type UseFormRegister, type UseFormSetValue } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { z } from 'zod';
import { asApiError } from '@/api/errors';
import { Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { CustomerSelect, VendorSelect } from '@/components/forms/entity-selects';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { AddIcon, DeleteIcon } from '@/constants/icons';
import { UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { cn } from '@/utils/cn';
import { formatDate, todayIso } from '@/utils/dates';
import { dec, sumAmounts, toAmount } from '@/utils/money';
import { accountingApi, keys, TAX_COMPONENTS, type ManualJournalBody } from '../api';
import { AccountPicker } from '../components/AccountPicker';
import { useFinancialYear } from '../components/period';

// ---- form model -----------------------------------------------------------------------------

/** The backend's amount format: non-negative, up to 15 digits and 2 decimals. */
const AMOUNT = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;
const valid = (s: string) => AMOUNT.test(s.trim());
const amountOf = (s: string) => (valid(s) ? s.trim() : '0');
const hasAmount = (l: { debit: string; credit: string }) => dec(amountOf(l.debit)).gt(0) || dec(amountOf(l.credit)).gt(0);

const amountField = z.string().refine((v) => v.trim() === '' || valid(v), 'Up to 2 decimals, no minus sign');

const lineSchema = z
  .object({
    accountId: z.string().nullable(),
    accountLabel: z.string().optional(),
    accountSubtype: z.string().optional(),
    description: z.string().max(500, 'At most 500 characters'),
    debit: amountField,
    credit: amountField,
    customerId: z.string().nullable(),
    customerLabel: z.string().optional(),
    vendorId: z.string().nullable(),
    vendorLabel: z.string().optional(),
    taxComponent: z.enum(['', 'cgst', 'sgst', 'igst', 'cess']),
  })
  .superRefine((l, ctx) => {
    const d = dec(amountOf(l.debit));
    const c = dec(amountOf(l.credit));
    if (d.gt(0) && c.gt(0)) ctx.addIssue({ code: 'custom', path: ['credit'], message: 'A line is either a debit or a credit, not both' });
    if ((d.gt(0) || c.gt(0)) && !l.accountId) ctx.addIssue({ code: 'custom', path: ['accountId'], message: 'Choose an account' });
    if (l.accountId && l.accountSubtype === 'accounts_receivable' && !l.customerId) ctx.addIssue({ code: 'custom', path: ['customerId'], message: 'Receivable lines need a customer' });
    if (l.accountId && l.accountSubtype === 'accounts_payable' && !l.vendorId) ctx.addIssue({ code: 'custom', path: ['vendorId'], message: 'Payable lines need a vendor' });
  });

const schema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the journal date'),
    reference: z.string().max(100, 'At most 100 characters'),
    notes: z.string().max(1000, 'At most 1000 characters'),
    lines: z.array(lineSchema).min(2).max(500, 'At most 500 lines'),
  })
  .superRefine((v, ctx) => {
    const used = v.lines.filter(hasAmount);
    if (used.length < 2) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'A journal needs at least two lines with an amount.' });
    const debits = sumAmounts(used.map((l) => amountOf(l.debit)));
    const credits = sumAmounts(used.map((l) => amountOf(l.credit)));
    if (!dec(debits).eq(credits)) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Total debits must equal total credits.' });
  });

type Values = z.infer<typeof schema>;
type LineValues = Values['lines'][number];

const emptyLine = (): LineValues => ({ accountId: null, description: '', debit: '', credit: '', customerId: null, vendorId: null, taxComponent: '' });

// ---- page -------------------------------------------------------------------------------------

/** Post a manual journal (Zoho's "New Journal"): balanced debit and credit lines on any accounts. */
export default function JournalFormPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { lockDate } = useFinancialYear();
  const [formError, setFormError] = useState<{ title: string; message: string } | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { date: todayIso(), reference: '', notes: '', lines: [emptyLine(), emptyLine()] },
    mode: 'onTouched',
  });
  const { register, control, handleSubmit, setValue, setError, formState } = form;
  const { errors, isDirty } = formState;
  // Navigate only after the unsaved-changes guard has been released by a render.
  const [postedId, setPostedId] = useState<string | null>(null);
  useEffect(() => {
    if (postedId) void navigate(`/accounting/journals/${postedId}`);
  }, [postedId, navigate]);

  const save = useMutation({
    mutationFn: ({ body }: { body: ManualJournalBody; sent: number[] }) => accountingApi.createJournal(body),
    onSuccess: (j) => {
      qc.setQueryData(keys.journal(j.id), j);
      void qc.invalidateQueries({ queryKey: keys.journals });
      void qc.invalidateQueries({ queryKey: keys.accounts });
      void qc.invalidateQueries({ queryKey: keys.reports });
      void qc.invalidateQueries({ queryKey: keys.integrity });
      notify.success('Journal posted', `Journal #${j.entryNumber}${j.source.number ? ` (${j.source.number})` : ''}`);
      setPostedId(j.id);
    },
    onError: (err, { sent }) => {
      const e = asApiError(err);
      if (e.isNetwork) {
        setFormError({
          title: 'Not confirmed',
          message: 'The server did not confirm whether the journal was posted. Check the Journals list before posting it again, so it is not recorded twice.',
        });
        return;
      }
      // Backend positions refer to the lines we sent (blank rows are left out); map them to the rows on screen.
      const toRow = (n: number) => sent[n] ?? n;
      let attached = 0;
      for (const issue of e.fieldIssues) {
        const m = /^(?:body\.)?lines\.(\d+)\.(\w+)$/.exec(issue.path ?? '');
        if (m) {
          setError(`lines.${toRow(Number(m[1]))}.${m[2] as 'debit'}`, { type: 'server', message: issue.message });
          attached++;
        } else if (issue.path && /^(?:body\.)?(date|reference|notes)$/.test(issue.path)) {
          setError(issue.path.replace(/^body\./, '') as 'date', { type: 'server', message: issue.message });
          attached++;
        }
      }
      const d = e.details as { line?: unknown } | null;
      const line = d && typeof d.line === 'number' ? toRow(d.line - 1) : undefined;
      const message = line === undefined ? e.message : e.message.replace(/^Line \d+:/, `Line ${String(line + 1)}:`);
      if (e.rule === 'period_locked') setError('date', { type: 'server', message: e.message });
      setFormError({ title: 'Not posted', message: attached > 0 && !e.rule ? 'Some details need attention. They are marked below.' : message });
    },
  });

  const onSubmit = handleSubmit(
    (v) => {
      setFormError(null);
      if (lockDate && v.date <= lockDate) {
        setError('date', { type: 'lock', message: `The books are locked up to ${formatDate(lockDate)}. Choose a later date.` });
        return;
      }
      const sent: number[] = [];
      const lines: ManualJournalBody['lines'] = [];
      v.lines.forEach((l, i) => {
        if (!hasAmount(l) || !l.accountId) return;
        const d = dec(amountOf(l.debit));
        const c = dec(amountOf(l.credit));
        sent.push(i);
        lines.push({
          accountId: l.accountId,
          ...(d.gt(0) ? { debit: toAmount(d) } : {}),
          ...(c.gt(0) ? { credit: toAmount(c) } : {}),
          description: l.description.trim() || null,
          customerId: l.accountSubtype === 'accounts_receivable' ? l.customerId : null,
          vendorId: l.accountSubtype === 'accounts_payable' ? l.vendorId : null,
          taxComponent: l.taxComponent || null,
        });
      });
      save.mutate({ body: { date: v.date, reference: v.reference.trim() || null, notes: v.notes.trim() || null, lines }, sent });
    },
    () => { setFormError({ title: 'Not posted', message: 'Some details need attention. They are marked below.' }); },
  );

  return (
    <PageContainer>
      <PageHeader
        title="New manual journal"
        description="Record an adjustment directly in the ledger. Each line is a debit or a credit; the entry posts only when debits equal credits."
        breadcrumbs={[{ label: 'Accounting' }, { label: 'Journals', to: '/accounting/journals' }, { label: 'New manual journal' }]}
      />
      <UnsavedChangesGuard when={isDirty && !postedId} />
      <form noValidate onSubmit={(e) => void onSubmit(e)} className="space-y-6">
        {formError && <InlineAlert tone={formError.title === 'Not confirmed' ? 'warning' : 'danger'} title={formError.title}>{formError.message}</InlineAlert>}
        <Card>
          <CardBody className="pt-6">
            <FormSection title="Journal">
              <FormField label="Date" required error={errors.date?.message} hint={lockDate ? `The books are locked up to ${formatDate(lockDate)}.` : undefined}>
                {(f) => <Input {...f} {...register('date')} type="date" className="w-48" />}
              </FormField>
              <FormField label="Reference" error={errors.reference?.message} hint="Optional, e.g. a voucher number.">
                {(f) => <Input {...f} {...register('reference')} maxLength={100} autoComplete="off" />}
              </FormField>
              <FormField label="Notes" error={errors.notes?.message} hint="Why this entry is made. Shown on the journal and in reports." className="md:col-span-2">
                {(f) => <Textarea {...f} {...register('notes')} maxLength={1000} rows={2} />}
              </FormField>
            </FormSection>
          </CardBody>
        </Card>

        <JournalLines control={control} register={register} setValue={setValue} errors={errors} />

        <FormActions>
          <SaveBar control={control} pending={save.isPending} />
        </FormActions>
      </form>
    </PageContainer>
  );
}

// ---- totals (a check while typing; the backend re-checks and is authoritative) ---------------

function useTotals(control: Control<Values>) {
  const lines = useWatch({ control, name: 'lines' });
  const debits = sumAmounts(lines.map((l) => amountOf(l.debit)));
  const credits = sumAmounts(lines.map((l) => amountOf(l.credit)));
  const difference = toAmount(dec(debits).minus(credits));
  const invalid = lines.some((l) => (l.debit.trim() !== '' && !valid(l.debit)) || (l.credit.trim() !== '' && !valid(l.credit)));
  const twoSided = lines.some((l) => dec(amountOf(l.debit)).gt(0) && dec(amountOf(l.credit)).gt(0));
  const used = lines.filter(hasAmount).length;
  const balanced = dec(difference).isZero();
  const ready = balanced && dec(debits).gt(0) && used >= 2 && !invalid && !twoSided;
  const reason = invalid
    ? 'Fix the amounts marked as invalid.'
    : twoSided
      ? 'A line cannot have both a debit and a credit.'
      : used < 2
        ? 'Enter amounts on at least two lines.'
        : !balanced
          ? 'Debits must equal credits before the journal can be posted.'
          : '';
  return { debits, credits, difference, balanced, ready, reason };
}

/** Buttons plus the difference, always in view in the sticky bar. */
function SaveBar({ control, pending }: { control: Control<Values>; pending: boolean }) {
  const t = useTotals(control);
  return (
    <>
      <Button type="submit" loading={pending} disabled={!t.ready} aria-describedby="journal-save-reason">
        Post journal
      </Button>
      <Button variant="outline" asChild>
        <Link to="/accounting/journals">Cancel</Link>
      </Button>
      <p id="journal-save-reason" className="ml-auto flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
        {t.reason && <span>{t.reason}</span>}
        <span className={t.balanced ? 'text-foreground-secondary' : 'font-medium text-danger'}>
          Difference (check) <Money value={t.difference} />
        </span>
      </p>
    </>
  );
}

function BalanceCheck({ control }: { control: Control<Values> }) {
  const t = useTotals(control);
  const diff = dec(t.difference);
  return (
    <section aria-labelledby="balance-check-title" className="w-full rounded-lg border border-border bg-surface p-4 text-sm lg:w-96">
      <h2 id="balance-check-title" className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Balance check
      </h2>
      <dl>
        <div className="flex justify-between gap-6 py-1">
          <dt className="text-foreground-secondary">Total debits</dt>
          <dd><Money value={t.debits} /></dd>
        </div>
        <div className="flex justify-between gap-6 py-1">
          <dt className="text-foreground-secondary">Total credits</dt>
          <dd><Money value={t.credits} /></dd>
        </div>
        <div className={cn('flex justify-between gap-6 border-t border-border pt-2 text-base font-semibold', t.balanced ? 'text-foreground' : 'text-danger')}>
          <dt>Difference</dt>
          <dd><Money value={t.difference} /></dd>
        </div>
      </dl>
      <p className={cn('mt-2 text-[13px] font-medium', t.balanced ? 'text-success' : 'text-danger')} role="status" aria-live="polite">
        {t.balanced
          ? dec(t.debits).gt(0) ? 'Debits equal credits.' : 'Enter the amounts.'
          : `Out of balance: ${diff.gt(0) ? 'debits' : 'credits'} are higher by the difference shown.`}
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        A check while you type. The server checks the entry again when you post it and records only balanced journals.
      </p>
    </section>
  );
}

// ---- lines ------------------------------------------------------------------------------------

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  return message ? <p id={id} className="mt-1 text-xs font-medium text-danger">{message}</p> : null;
}

function JournalLines({ control, register, setValue, errors }: { control: Control<Values>; register: UseFormRegister<Values>; setValue: UseFormSetValue<Values>; errors: FieldErrors<Values> }) {
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const linesError = errors.lines?.message ?? errors.lines?.root?.message;
  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface scrollbar-thin">
        <table className="w-full min-w-[1080px] border-collapse text-sm">
          <caption className="sr-only">Journal lines</caption>
          <thead className="bg-surface-muted">
            <tr className="border-b border-border text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <th scope="col" className="w-8 px-3 py-2.5">#</th>
              <th scope="col" className="min-w-64 px-3 py-2.5">Account</th>
              <th scope="col" className="min-w-48 px-3 py-2.5">Description</th>
              <th scope="col" className="w-56 px-3 py-2.5">Contact</th>
              <th scope="col" className="w-28 px-3 py-2.5">GST tag</th>
              <th scope="col" className="w-36 px-3 py-2.5 text-right">Debit (₹)</th>
              <th scope="col" className="w-36 px-3 py-2.5 text-right">Credit (₹)</th>
              <th scope="col" className="w-10 px-2 py-2.5"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f, i) => {
              const e = errors.lines?.[i];
              const line = lines[i];
              const n = String(i + 1);
              const eid = (k: string) => `line-${f.id}-${k}-error`;
              const subtype = line?.accountSubtype;
              return (
                <tr key={f.id} className="border-b border-border align-top last:border-b-0">
                  <td className="px-3 pt-4 text-muted-foreground tabular">{n}</td>
                  <td className="px-3 py-2.5">
                    <AccountPicker
                      aria-label={`Line ${n} account`}
                      aria-invalid={e?.accountId ? true : undefined}
                      aria-describedby={e?.accountId ? eid('account') : undefined}
                      value={line?.accountId ?? null}
                      selectedLabel={line?.accountLabel}
                      onChange={(id, account) => {
                        setValue(`lines.${i}.accountId`, id, { shouldDirty: true, shouldValidate: !!e });
                        setValue(`lines.${i}.accountLabel`, account ? (account.code ? `${account.code} · ${account.name}` : account.name) : undefined);
                        setValue(`lines.${i}.accountSubtype`, account?.subtype);
                        if (account?.subtype !== 'accounts_receivable') setValue(`lines.${i}.customerId`, null);
                        if (account?.subtype !== 'accounts_payable') setValue(`lines.${i}.vendorId`, null);
                      }}
                    />
                    <FieldError id={eid('account')} message={e?.accountId?.message} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Input {...register(`lines.${i}.description`)} aria-label={`Line ${n} description`} aria-invalid={e?.description ? true : undefined} maxLength={500} placeholder="Description" />
                    <FieldError id={eid('description')} message={e?.description?.message} />
                  </td>
                  <td className="px-3 py-2.5">
                    {subtype === 'accounts_receivable' ? (
                      <>
                        <CustomerSelect
                          aria-label={`Line ${n} customer`}
                          aria-required
                          aria-invalid={e?.customerId ? true : undefined}
                          aria-describedby={e?.customerId ? eid('customer') : undefined}
                          value={line?.customerId ?? null}
                          selectedLabel={line?.customerLabel}
                          onChange={(v, o) => {
                            setValue(`lines.${i}.customerId`, v, { shouldDirty: true, shouldValidate: !!e });
                            setValue(`lines.${i}.customerLabel`, o?.label);
                          }}
                        />
                        <FieldError id={eid('customer')} message={e?.customerId?.message} />
                      </>
                    ) : subtype === 'accounts_payable' ? (
                      <>
                        <VendorSelect
                          aria-label={`Line ${n} vendor`}
                          aria-required
                          aria-invalid={e?.vendorId ? true : undefined}
                          aria-describedby={e?.vendorId ? eid('vendor') : undefined}
                          value={line?.vendorId ?? null}
                          selectedLabel={line?.vendorLabel}
                          onChange={(v, o) => {
                            setValue(`lines.${i}.vendorId`, v, { shouldDirty: true, shouldValidate: !!e });
                            setValue(`lines.${i}.vendorLabel`, o?.label);
                          }}
                        />
                        <FieldError id={eid('vendor')} message={e?.vendorId?.message} />
                      </>
                    ) : (
                      <p className="pt-2 text-xs text-muted-foreground">Only for receivable or payable accounts</p>
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <NativeSelect {...register(`lines.${i}.taxComponent`)} aria-label={`Line ${n} GST tag`} className="px-2 pr-7">
                      <option value="">None</option>
                      {TAX_COMPONENTS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                    </NativeSelect>
                  </td>
                  <td className="px-3 py-2.5">
                    <Input
                      {...register(`lines.${i}.debit`)}
                      aria-label={`Line ${n} debit`}
                      aria-invalid={e?.debit ? true : undefined}
                      aria-describedby={e?.debit ? eid('debit') : undefined}
                      inputMode="decimal"
                      placeholder="0.00"
                      autoComplete="off"
                      className="text-right tabular"
                    />
                    <FieldError id={eid('debit')} message={e?.debit?.message} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Input
                      {...register(`lines.${i}.credit`)}
                      aria-label={`Line ${n} credit`}
                      aria-invalid={e?.credit ? true : undefined}
                      aria-describedby={e?.credit ? eid('credit') : undefined}
                      inputMode="decimal"
                      placeholder="0.00"
                      autoComplete="off"
                      className="text-right tabular"
                    />
                    <FieldError id={eid('credit')} message={e?.credit?.message} />
                  </td>
                  <td className="px-2 pt-3">
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove line ${n}`} disabled={fields.length <= 2} onClick={() => { remove(i); }}>
                      <DeleteIcon aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {linesError && <InlineAlert tone="danger">{linesError}</InlineAlert>}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-2">
          <Button variant="secondary" icon={<AddIcon />} disabled={fields.length >= 500} onClick={() => { append(emptyLine()); }}>
            Add line
          </Button>
          <p className="max-w-md text-xs text-muted-foreground">
            Rows without an amount are left out. Receivable lines need a customer and payable lines a vendor. The GST tag marks a line as CGST, SGST, IGST or cess in the GST summary.
          </p>
        </div>
        <BalanceCheck control={control} />
      </div>
    </div>
  );
}
