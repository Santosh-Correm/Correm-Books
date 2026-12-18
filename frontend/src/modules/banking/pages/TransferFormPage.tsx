import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { api, unwrap } from '@/api/client';
import { asApiError } from '@/api/errors';
import { Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { todayIso } from '@/utils/dates';
import { normaliseAmountInput } from '@/utils/money';
import { bankKeys, useBankAccounts, useIdempotentAttempt, type TransferBody } from '../api';
import { TransferAccountSelect } from '../components/account-selects';

const schema = z
  .object({
    fromAccountId: z.string().min(1, 'Choose the account the money left'),
    toAccountId: z.string().min(1, 'Choose the account the money went to'),
    transferDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date'),
    amount: z.string().trim().min(1, 'Enter the amount').refine((v) => normaliseAmountInput(v) !== null && !v.trim().startsWith('-'), 'Enter an amount with up to 2 decimals').refine((v) => { const n = normaliseAmountInput(v); return n === null || n !== '0.00'; }, 'The amount must be more than zero'),
    reference: z.string().trim().max(100, 'At most 100 characters'),
    description: z.string().trim().max(500, 'At most 500 characters'),
  })
  .superRefine((v, ctx) => {
    if (v.fromAccountId && v.fromAccountId === v.toAccountId) ctx.addIssue({ code: 'custom', path: ['toAccountId'], message: 'Choose two different accounts' });
  });
type Values = z.infer<typeof schema>;

/** Record money moved between two own accounts (Dr receiving account / Cr paying account). */
export default function TransferFormPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const attempt = useIdempotentAttempt();
  const [formError, setFormError] = useState<{ title: string; text: string } | null>(null);
  const balances = useBankAccounts();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    mode: 'onTouched',
    defaultValues: { fromAccountId: params.get('fromAccountId') ?? '', toAccountId: params.get('toAccountId') ?? '', transferDate: todayIso(), amount: '', reference: '', description: '' },
  });
  const { register, control, handleSubmit, setError, formState: { errors, isDirty } } = form;
  const [fromId, toId] = useWatch({ control, name: ['fromAccountId', 'toAccountId'] });
  const balanceOf = (id: string) => balances.data?.find((a) => a.accountId === id);

  const save = useMutation({
    mutationFn: ({ body, key }: { body: TransferBody; key: string }) => unwrap(api.POST('/api/v1/bank-transfers', { body, headers: { 'Idempotency-Key': key } })),
    onSuccess: (t) => {
      attempt.reset();
      qc.setQueryData(bankKeys.transfer(t.id), t);
      void qc.invalidateQueries({ queryKey: bankKeys.transfers });
      void qc.invalidateQueries({ queryKey: bankKeys.all });
      void qc.invalidateQueries({ queryKey: ['accounts'] });
      notify.success('Transfer recorded');
      void navigate(`/banking/transfers/${t.id}`, { replace: true, state: AFTER_SAVE });
    },
    onError: (err) => {
      const e = asApiError(err);
      if (e.isNetwork || e.code === 'TIMEOUT') {
        setFormError({ title: 'Not confirmed', text: `${e.message} Press "Record transfer" again to resend the same request; it is recorded only once.` });
        return;
      }
      const attached = applyServerErrors(err, setError);
      setFormError({ title: 'Not saved', text: attached > 0 ? 'Some details need attention. They are marked below.' : e.message });
    },
  });

  const onSubmit = handleSubmit((v) => {
    setFormError(null);
    const body: TransferBody = {
      fromAccountId: v.fromAccountId,
      toAccountId: v.toAccountId,
      transferDate: v.transferDate,
      amount: normaliseAmountInput(v.amount) ?? v.amount,
      reference: v.reference || null,
      description: v.description || null,
    };
    save.mutate({ body, key: attempt.keyFor(body) });
  });

  const from = balanceOf(fromId);
  const to = balanceOf(toId);
  return (
    <PageContainer width="form">
      <PageHeader title="New transfer" breadcrumbs={[{ label: 'Banking', to: '/banking' }, { label: 'Transfers', to: '/banking/transfers' }, { label: 'New' }]} description="Records money moved between two of your accounts. It does not instruct your bank to move money." />
      <UnsavedChangesGuard when={isDirty} />
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-6">
        {formError && <InlineAlert tone="danger" title={formError.title}>{formError.text}</InlineAlert>}
        <Card>
          <CardBody className="pt-6">
            <FormSection title="Transfer">
              <FormField label="From account" required error={errors.fromAccountId?.message} hint={from ? <>Balance today <Money value={from.balance} /></> : 'Bank, card, cash or other current asset account'}>
                {(f) => <Controller control={control} name="fromAccountId" render={({ field }) => <TransferAccountSelect {...f} value={field.value} onChange={field.onChange} exclude={toId || undefined} />} />}
              </FormField>
              <FormField label="To account" required error={errors.toAccountId?.message} hint={to ? <>Balance today <Money value={to.balance} /></> : undefined}>
                {(f) => <Controller control={control} name="toAccountId" render={({ field }) => <TransferAccountSelect {...f} value={field.value} onChange={field.onChange} exclude={fromId || undefined} />} />}
              </FormField>
              <FormField label="Date" required error={errors.transferDate?.message}>
                {(f) => <Input {...f} type="date" {...register('transferDate')} />}
              </FormField>
              <FormField label="Amount (₹)" required error={errors.amount?.message}>
                {(f) => <Input {...f} {...register('amount')} inputMode="decimal" className="tabular" autoComplete="off" />}
              </FormField>
              <FormField label="Reference" error={errors.reference?.message} hint="e.g. UTR or cheque number">
                {(f) => <Input {...f} {...register('reference')} maxLength={100} autoComplete="off" />}
              </FormField>
              <FormField label="Description" error={errors.description?.message} className="md:col-span-2">
                {(f) => <Textarea {...f} {...register('description')} rows={3} maxLength={500} />}
              </FormField>
            </FormSection>
          </CardBody>
        </Card>
        <FormActions>
          <Button type="submit" loading={save.isPending}>Record transfer</Button>
          <Button variant="outline" asChild>
            <Link to="/banking/transfers">Cancel</Link>
          </Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}
