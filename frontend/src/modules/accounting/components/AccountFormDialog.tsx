import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { asApiError } from '@/api/errors';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { ACCOUNT_SUBTYPES, ACCOUNT_TYPES, accountingApi, accountName, keys, subtypeLabel, typeLabel, typeOfSubtype, type Account, type AccountSubtype } from '../api';

const schema = z.object({
  name: z.string().trim().min(1, 'Enter the account name').max(150, 'At most 150 characters'),
  code: z.string().trim().regex(/^$|^[A-Za-z0-9.-]{1,20}$/, 'Use up to 20 letters, digits, "." or "-"'),
  subtype: z.string().min(1, 'Choose the account type'),
  parentId: z.string(),
  description: z.string().max(500, 'At most 500 characters'),
});
type Values = z.infer<typeof schema>;

/** Ids of an account and everything below it (an account cannot be placed under itself). */
function selfAndDescendants(id: string, all: readonly Account[]): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const a of all) {
      if (a.parentId && out.has(a.parentId) && !out.has(a.id)) {
        out.add(a.id);
        grew = true;
      }
    }
  }
  return out;
}

/**
 * Add or change an account (Zoho's "New account" dialog). The backend decides:
 * system accounts keep their type, an account with transactions keeps its
 * account type, and receivable / payable accounts are system-maintained.
 */
export function AccountFormDialog({ open, onOpenChange, account, defaultSubtype, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; account?: Account; defaultSubtype?: AccountSubtype; onSaved?: (a: Account) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent title={account ? `Edit ${account.name}` : 'New account'} description={account ? 'Changes apply to every past and future transaction on this account.' : 'Add an account to the chart of accounts.'} size="lg">
          <AccountForm account={account} defaultSubtype={defaultSubtype} onDone={(a) => { onOpenChange(false); onSaved?.(a); }} onCancel={() => { onOpenChange(false); }} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function AccountForm({ account, defaultSubtype, onDone, onCancel }: { account: Account | undefined; defaultSubtype: AccountSubtype | undefined; onDone: (a: Account) => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const all = useQuery({ queryKey: keys.allAccounts, queryFn: ({ signal }) => accountingApi.listAccounts({}, signal) });
  const isSystem = !!account?.systemKey;
  const { register, handleSubmit, control, setError, setValue, formState: { errors } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: account?.name ?? '',
      code: account?.code ?? '',
      subtype: account?.subtype ?? defaultSubtype ?? '',
      parentId: account?.parentId ?? '',
      description: account?.description ?? '',
    },
    mode: 'onTouched',
  });
  const subtype = useWatch({ control, name: 'subtype' });
  const type = typeOfSubtype(subtype);
  const excluded = account ? selfAndDescendants(account.id, all.data ?? []) : new Set<string>();
  const parents = (all.data ?? []).filter((a) => a.type === type && !excluded.has(a.id)).sort((a, b) => (a.code ?? a.name).localeCompare(b.code ?? b.name));
  const currentSystemOnly = ACCOUNT_SUBTYPES.find((s) => s.value === account?.subtype)?.systemOnly === true;

  const save = useMutation({
    mutationFn: (v: Values) => {
      const common = { name: v.name.trim(), code: v.code.trim() || null, parentId: v.parentId || null, description: v.description.trim() || null };
      if (account) {
        const changedSubtype = !isSystem && v.subtype !== account.subtype;
        return accountingApi.updateAccount(account.id, { version: account.version, ...common, ...(changedSubtype ? { subtype: v.subtype as AccountSubtype } : {}) });
      }
      return accountingApi.createAccount({ ...common, subtype: v.subtype as AccountSubtype });
    },
    onSuccess: (a) => {
      // Create/update answers do not carry the ledger balance; keep the one we had.
      qc.setQueryData<Account>(keys.account(a.id), (old) => ({ ...a, ...(old?.balance !== undefined ? { balance: old.balance } : {}) }));
      void qc.invalidateQueries({ queryKey: keys.accounts });
      notify.success(account ? 'Account updated' : 'Account created', accountName(a));
      onDone(a);
    },
    onError: (err) => {
      const e = asApiError(err);
      const attached = applyServerErrors(err, setError);
      if (e.code === 'CONCURRENT_UPDATE') setFormError('Someone else changed this account while you were editing. Close this dialog and open it again to see their changes.');
      else if (e.code === 'DUPLICATE_RECORD' && attached === 0) setFormError(`${e.message} Account names and codes must be unique.`);
      else if (attached === 0) setFormError(e.message);
      else setFormError('Some details need attention. They are marked below.');
    },
  });

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(e) => void handleSubmit((v) => { setFormError(null); save.mutate(v); })(e)}
    >
      {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}
      {isSystem && (
        <InlineAlert tone="info" title="System account">
          CORREM BOOKS posts to this account automatically. You can rename it or change its code and description, but not its type, and it cannot be deactivated or deleted.
        </InlineAlert>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {isSystem || currentSystemOnly ? (
          <FormField label="Account type" hint="The type of a system account cannot change.">
            {(f) => <Input {...f} value={`${typeLabel(account?.type ?? '')} · ${subtypeLabel(account?.subtype ?? '')}`} readOnly />}
          </FormField>
        ) : (
          <FormField label="Account type" required error={errors.subtype?.message} hint={account ? 'An account with transactions can only move to a type in the same group.' : undefined}>
            {(f) => (
              <NativeSelect {...f} {...register('subtype', { onChange: () => { setValue('parentId', ''); } })}>
                <option value="">Select an account type</option>
                {ACCOUNT_TYPES.map((t) => (
                  <optgroup key={t.value} label={t.plural}>
                    {ACCOUNT_SUBTYPES.filter((s) => s.type === t.value && !s.systemOnly).map((s) => (
                      <option key={s.value} value={s.value}>{s.label}</option>
                    ))}
                  </optgroup>
                ))}
              </NativeSelect>
            )}
          </FormField>
        )}
        <FormField label="Account code" error={errors.code?.message} hint="Optional. Up to 20 letters, digits, “.” or “-”.">
          {(f) => <Input {...f} {...register('code')} maxLength={20} autoComplete="off" className="font-mono" />}
        </FormField>
        <FormField label="Account name" required error={errors.name?.message} className="sm:col-span-2">
          {(f) => <Input {...f} {...register('name')} maxLength={150} autoComplete="off" />}
        </FormField>
        <FormField
          label="Parent account"
          error={errors.parentId?.message}
          hint={type ? `Optional. Only ${typeLabel(type).toLowerCase()} accounts can be parents of this account.` : 'Choose the account type first.'}
          className="sm:col-span-2"
        >
          {(f) => (
            <NativeSelect {...f} {...register('parentId')}>
              <option value="">None (top level)</option>
              {parents.map((p) => (
                <option key={p.id} value={p.id}>{accountName(p)}{p.isActive ? '' : ' (inactive)'}</option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField label="Description" error={errors.description?.message} className="sm:col-span-2">
          {(f) => <Textarea {...f} {...register('description')} rows={3} maxLength={500} />}
        </FormField>
      </div>
      {subtype === 'bank' || subtype === 'credit_card' ? (
        <p className="text-xs text-muted-foreground">To keep bank details, import statements and reconcile, add bank and card accounts from Banking instead.</p>
      ) : null}
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="secondary" onClick={onCancel} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" loading={save.isPending}>{account ? 'Save changes' : 'Save account'}</Button>
      </div>
    </form>
  );
}
