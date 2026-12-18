import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { z } from 'zod';
import { api, unwrap } from '@/api/client';
import { asApiError } from '@/api/errors';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { bankKeys, type BankAccount, type BankAccountCreateBody, type BankDetailsBody } from '../api';

const text = (max: number) => z.string().trim().max(max, `At most ${String(max)} characters`);

const schema = z.object({
  mode: z.enum(['create', 'edit']),
  name: text(150),
  code: text(20),
  kind: z.enum(['bank', 'credit_card']),
  description: text(500),
  bankName: text(150),
  accountHolderName: text(150),
  accountNumber: z.string().trim().regex(/^$|^[0-9]{6,20}$/, 'Use 6 to 20 digits, without spaces'),
  removeNumber: z.boolean(),
  ifsc: z.string().trim().toUpperCase().regex(/^$|^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC is 4 letters, then 0, then 6 letters or digits (e.g. HDFC0001234)'),
  branch: text(150),
  isPrimary: z.boolean(),
}).superRefine((v, ctx) => {
  if (v.mode === 'create' && !v.name) ctx.addIssue({ code: 'custom', path: ['name'], message: 'Enter the account name' });
});
type Values = z.infer<typeof schema>;

const orNull = (s: string) => (s === '' ? null : s);

/**
 * Add a bank or credit card account (a chart-of-accounts entry with bank
 * details), or change the bank details of an existing one. Account numbers are
 * stored encrypted by the backend; only the masked value is ever shown.
 */
export function AccountFormDialog({ open, onOpenChange, account }: { open: boolean; onOpenChange: (o: boolean) => void; account?: BankAccount | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <AccountForm account={account} onClose={() => { onOpenChange(false); }} />}
    </Dialog>
  );
}

function AccountForm({ account, onClose }: { account: BankAccount | undefined; onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const editing = !!account;
  const d = account?.details;
  const [formError, setFormError] = useState<string | null>(null);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    mode: 'onTouched',
    defaultValues: {
      mode: editing ? 'edit' : 'create',
      name: account?.name ?? '',
      code: account?.code ?? '',
      kind: account?.kind === 'credit_card' ? 'credit_card' : 'bank',
      description: '',
      bankName: d?.bankName ?? '',
      accountHolderName: d?.accountHolderName ?? '',
      accountNumber: '',
      removeNumber: false,
      ifsc: d?.ifsc ?? '',
      branch: d?.branch ?? '',
      isPrimary: d?.isPrimary ?? false,
    },
  });
  const { register, handleSubmit, setError, setValue, control, formState: { errors } } = form;
  const [kind, removeNumber, isPrimary] = useWatch({ control, name: ['kind', 'removeNumber', 'isPrimary'] });

  const save = useMutation({
    mutationFn: async (v: Values): Promise<BankAccount> => {
      if (!account) {
        const body: BankAccountCreateBody = {
          name: v.name,
          code: orNull(v.code),
          kind: v.kind,
          description: orNull(v.description),
          bankName: orNull(v.bankName),
          accountHolderName: orNull(v.accountHolderName),
          accountNumber: orNull(v.accountNumber),
          ifsc: orNull(v.ifsc),
          branch: orNull(v.branch),
          isPrimary: v.isPrimary,
        };
        return unwrap(api.POST('/api/v1/bank-accounts', { body }));
      }
      const body: BankDetailsBody = {
        ...(d ? { version: d.version } : {}),
        bankName: orNull(v.bankName),
        accountHolderName: orNull(v.accountHolderName),
        ifsc: orNull(v.ifsc),
        branch: orNull(v.branch),
        isPrimary: v.isPrimary,
        // Empty = keep the stored number; "remove" clears it.
        ...(v.accountNumber ? { accountNumber: v.accountNumber } : v.removeNumber ? { accountNumber: null } : {}),
      };
      return unwrap(api.PUT('/api/v1/bank-accounts/{accountId}/details', { params: { path: { accountId: account.accountId } }, body }));
    },
    onSuccess: (a) => {
      qc.setQueryData(bankKeys.one(a.accountId), a);
      void qc.invalidateQueries({ queryKey: bankKeys.all });
      void qc.invalidateQueries({ queryKey: ['accounts'] });
      notify.success(editing ? 'Bank details saved' : 'Account added', a.name);
      onClose();
      if (!editing) void navigate(`/banking/accounts/${a.accountId}`);
    },
    onError: (err) => {
      const e = asApiError(err);
      const attached = applyServerErrors(err, setError);
      if (e.code === 'CONCURRENT_UPDATE') setFormError('Someone else changed these bank details while you were editing. Close this window, reload the page and make your change again.');
      else setFormError(attached > 0 ? 'Some details need attention. They are marked below.' : e.message);
    },
  });

  const onSubmit = handleSubmit((v) => { setFormError(null); save.mutate(v); });
  return (
    <DialogContent
      size="lg"
      title={editing ? `Bank details · ${account.name}` : 'Add a bank or credit card account'}
      description={editing ? 'The account name and code are changed in the chart of accounts.' : 'Creates the account in the chart of accounts. Statements are imported from files; no live bank connection is made.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button type="submit" form="bank-account-form" loading={save.isPending}>{editing ? 'Save details' : 'Add account'}</Button>
        </>
      }
    >
      <form id="bank-account-form" onSubmit={(e) => void onSubmit(e)} noValidate className="space-y-5">
        {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}
        {!editing && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <fieldset className="sm:col-span-2">
              <legend className="mb-2 text-[13px] font-medium text-foreground-secondary">Account type</legend>
              <div className="flex flex-wrap gap-6">
                {(['bank', 'credit_card'] as const).map((k) => (
                  <label key={k} className="flex items-center gap-2 text-sm text-foreground">
                    <input type="radio" value={k} {...register('kind')} checked={kind === k} className="size-4 accent-[var(--accent)]" />
                    {k === 'bank' ? 'Bank account' : 'Credit card'}
                  </label>
                ))}
              </div>
            </fieldset>
            <FormField label="Account name" required error={errors.name?.message} hint="As it should appear in the chart of accounts, e.g. HDFC Current Account.">
              {(f) => <Input {...f} {...register('name')} autoComplete="off" />}
            </FormField>
            <FormField label="Account code" error={errors.code?.message} hint="Optional.">
              {(f) => <Input {...f} {...register('code')} autoComplete="off" />}
            </FormField>
            <FormField label="Description" error={errors.description?.message} className="sm:col-span-2">
              {(f) => <Textarea {...f} {...register('description')} rows={2} />}
            </FormField>
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <p className="text-base font-semibold text-foreground sm:col-span-2">{kind === 'credit_card' ? 'Card details' : 'Bank details'}</p>
          <FormField label={kind === 'credit_card' ? 'Card issuer' : 'Bank name'} error={errors.bankName?.message}>
            {(f) => <Input {...f} {...register('bankName')} autoComplete="off" />}
          </FormField>
          <FormField label="Account holder" error={errors.accountHolderName?.message}>
            {(f) => <Input {...f} {...register('accountHolderName')} autoComplete="off" />}
          </FormField>
          <FormField
            label={kind === 'credit_card' ? 'Card account number' : 'Account number'}
            error={errors.accountNumber?.message}
            hint={d?.accountNumberMasked ? `Stored: ${d.accountNumberMasked}. Leave empty to keep it.` : 'Stored encrypted; only the last four digits are shown later.'}
          >
            {(f) => <Input {...f} {...register('accountNumber')} inputMode="numeric" autoComplete="off" disabled={removeNumber} className="font-mono" />}
          </FormField>
          {kind === 'bank' && (
            <FormField label="IFSC" error={errors.ifsc?.message}>
              {(f) => <Input {...f} {...register('ifsc')} maxLength={11} autoComplete="off" className="font-mono uppercase" />}
            </FormField>
          )}
          {kind === 'bank' && (
            <FormField label="Branch" error={errors.branch?.message}>
              {(f) => <Input {...f} {...register('branch')} autoComplete="off" />}
            </FormField>
          )}
          {editing && d?.accountNumberMasked && (
            <div className="flex items-center gap-2 sm:col-span-2">
              <Checkbox id="remove-number" checked={removeNumber} onCheckedChange={(v) => { setValue('removeNumber', v); if (v) setValue('accountNumber', ''); }} />
              <Label htmlFor="remove-number">Remove the stored account number</Label>
            </div>
          )}
          <div className="flex items-center gap-2 sm:col-span-2">
            <Checkbox id="is-primary" checked={isPrimary} onCheckedChange={(v) => { setValue('isPrimary', v, { shouldDirty: true }); }} />
            <Label htmlFor="is-primary">Primary account of the organisation</Label>
          </div>
        </div>
      </form>
    </DialogContent>
  );
}
