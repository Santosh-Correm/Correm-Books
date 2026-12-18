import { useRef, useState, type ReactNode } from 'react';
import { asApiError, errorMessage } from '@/api/errors';
import { Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { FormField } from '@/components/forms/form-field';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { todayIso } from '@/utils/dates';
import { newIdempotencyKey } from '@/utils/ids';
import type { Expense, ReimburseBody } from '../api';
import { PaymentAccountSelect } from './account-selects';

/** Confirmation that needs a reason (reject, void, void reimbursement): 3–500 characters, as the backend requires. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  reasonLabel = 'Reason',
  tone = 'danger',
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  reasonLabel?: string;
  tone?: 'danger' | 'primary';
  pending: boolean;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(o) => { if (!o) { setReason(''); setError(undefined); } onOpenChange(o); }}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      tone={tone}
      pending={pending}
      onConfirm={() => {
        const r = reason.trim();
        if (r.length < 3) { setError('Enter a reason of at least 3 characters'); return; }
        if (r.length > 500) { setError('At most 500 characters'); return; }
        setError(undefined);
        onConfirm(r);
      }}
    >
      <FormField label={reasonLabel} required error={error} hint="Kept in the expense's history.">
        {(f) => <Textarea {...f} value={reason} onChange={(e) => { setReason(e.target.value); if (error) setError(undefined); }} rows={3} maxLength={500} />}
      </FormField>
    </ConfirmDialog>
  );
}

/**
 * Records the reimbursement of an approved, employee-paid expense. The request
 * carries an Idempotency-Key that stays the same while the user retries the
 * same details (e.g. after a network failure), so it can never post twice; any
 * change of the details, or a success, starts a new key.
 */
export function ReimburseDialog({
  open,
  onOpenChange,
  expense,
  pending,
  onReimburse,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  expense: Expense;
  pending: boolean;
  onReimburse: (body: ReimburseBody, idempotencyKey: string) => Promise<unknown>;
}) {
  const today = todayIso();
  const [date, setDate] = useState(today < expense.expenseDate ? expense.expenseDate : today);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [accountLabel, setAccountLabel] = useState<string | undefined>();
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<{ date?: string; account?: string; reference?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const attempt = useRef<{ key: string; signature: string } | null>(null);

  const submit = async () => {
    const next: typeof errors = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) next.date = 'Enter the date the employee was paid';
    else if (date < expense.expenseDate) next.date = 'A reimbursement cannot be dated before the expense';
    if (!accountId) next.account = 'Choose the bank or cash account the money was paid from';
    if (reference.trim().length > 100) next.reference = 'At most 100 characters';
    setErrors(next);
    if (Object.keys(next).length > 0 || !accountId) return;
    const body: ReimburseBody = { reimbursementDate: date, paidFromAccountId: accountId, reference: reference.trim() || null };
    const signature = JSON.stringify(body);
    // Same details as the last (failed) attempt → same key, so a retry is answered from the first request.
    if (!attempt.current || attempt.current.signature !== signature) attempt.current = { key: newIdempotencyKey(), signature };
    setFailure(null);
    try {
      await onReimburse(body, attempt.current.key);
      attempt.current = null;
    } catch (err) {
      const e = asApiError(err);
      setFailure(
        e.isNetwork || e.code === 'TIMEOUT'
          ? `${errorMessage(err)} Press “Record reimbursement” again to retry: the retry uses the same request key, so the reimbursement is never recorded twice.`
          : errorMessage(err),
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!pending) onOpenChange(o); }}>
      <DialogContent
        title={`Record reimbursement of ${expense.expenseNumber}`}
        description={`Pays ${expense.employeeName ?? 'the employee'} back. Posts Dr Employee Reimbursements / Cr the account it was paid from.`}
        footer={
          <>
            <Button variant="secondary" disabled={pending} onClick={() => { onOpenChange(false); }}>
              Cancel
            </Button>
            <Button loading={pending} onClick={() => void submit()}>
              Record reimbursement
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-foreground">
            Amount: <Money value={expense.total} className="font-semibold" />
          </p>
          {failure && <InlineAlert tone="danger" title="Not recorded">{failure}</InlineAlert>}
          <FormField label="Reimbursement date" required error={errors.date}>
            {(f) => <Input {...f} type="date" min={expense.expenseDate} value={date} onChange={(e) => { setDate(e.target.value); }} />}
          </FormField>
          <FormField label="Paid from" required error={errors.account} hint="The bank or cash account the employee was paid from.">
            {(f) => (
              <PaymentAccountSelect
                {...f}
                value={accountId}
                selectedLabel={accountLabel}
                onChange={(v, o) => { setAccountId(v); setAccountLabel(o?.label); }}
              />
            )}
          </FormField>
          <FormField label="Reference" error={errors.reference} hint="Cheque or transfer reference, optional.">
            {(f) => <Input {...f} value={reference} maxLength={100} onChange={(e) => { setReference(e.target.value); }} autoComplete="off" />}
          </FormField>
        </div>
      </DialogContent>
    </Dialog>
  );
}
