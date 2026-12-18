import { useMutation, useQueryClient } from '@tanstack/react-query';
import { asApiError } from '@/api/errors';
import { notify } from '@/components/feedback/toast';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { accountingApi, accountName, keys, type Account } from '../api';

/** Mark an account active / inactive (system accounts cannot be deactivated; the backend refuses too). */
export function AccountStatusDialog({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (a: Account) => accountingApi.updateAccount(a.id, { version: a.version, isActive: !a.isActive }),
    onSuccess: (a) => {
      qc.setQueryData<Account>(keys.account(a.id), (old) => ({ ...a, ...(old?.balance !== undefined ? { balance: old.balance } : {}) }));
      void qc.invalidateQueries({ queryKey: keys.accounts });
      notify.success(a.isActive ? 'Account marked active' : 'Account marked inactive', accountName(a));
      onClose();
    },
    onError: (e) => {
      notify.error(e, asApiError(e).code === 'CONCURRENT_UPDATE' ? 'Someone else changed this account — reload and try again' : 'Could not change the status');
      onClose();
    },
  });
  const a = account;
  return (
    <ConfirmDialog
      open={!!a}
      onOpenChange={(o) => { if (!o) onClose(); }}
      title={a ? (a.isActive ? `Mark ${a.name} as inactive?` : `Mark ${a.name} as active?`) : ''}
      description={
        a?.isActive
          ? 'Inactive accounts cannot be chosen on new transactions. Existing transactions and reports are not affected.'
          : 'The account can be chosen on new transactions again.'
      }
      confirmLabel={a?.isActive ? 'Mark inactive' : 'Mark active'}
      tone="primary"
      pending={m.isPending}
      onConfirm={() => { if (a) m.mutate(a); }}
    />
  );
}

/** Delete an unused account (the backend refuses system accounts, accounts with transactions or sub-accounts). */
export function AccountDeleteDialog({ account, onClose, onDeleted }: { account: Account | null; onClose: () => void; onDeleted?: () => void }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: (a: Account) => accountingApi.deleteAccount(a.id),
    onSuccess: (_v, a) => {
      onClose();
      onDeleted?.();
      // Leave the deleted record out of the refresh: its page stays mounted until the
      // (lazy) list route has loaded, and a refetch would only answer 404.
      void qc.invalidateQueries({ queryKey: keys.accounts, predicate: (q) => q.queryKey[1] !== a.id });
      notify.success('Account deleted', accountName(a));
    },
    onError: (e) => { notify.error(e, 'Could not delete this account'); onClose(); },
  });
  const a = account;
  return (
    <ConfirmDialog
      open={!!a}
      onOpenChange={(o) => { if (!o) onClose(); }}
      title={a ? `Delete ${a.name}?` : ''}
      description="This cannot be undone. Only unused accounts can be deleted: an account with transactions should be marked inactive instead, and sub-accounts must be moved or deleted first."
      confirmLabel="Delete account"
      pending={m.isPending}
      onConfirm={() => { if (a) m.mutate(a); }}
    />
  );
}
