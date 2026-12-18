import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '@/api/errors';
import { Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { formatDate, todayIso } from '@/utils/dates';
import { accountLabel, payrollApi, payrollKeys, type PayrollPayBody, type PayrollRun } from '../api';

/**
 * Records the payment of an approved run's net pay. Posts Dr the net pay
 * payable account / Cr the bank or cash account. The backend refuses a second
 * payment of the same run, so a retry can never pay twice.
 */
export function RecordPaymentDialog({
  open,
  onOpenChange,
  run,
  pending,
  onPay,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  run: PayrollRun;
  pending: boolean;
  onPay: (body: PayrollPayBody) => Promise<unknown>;
}) {
  const defaults = useQuery({ queryKey: payrollKeys.defaults, queryFn: ({ signal }) => payrollApi.defaults(signal), enabled: open });
  const today = todayIso();
  const [date, setDate] = useState(today < run.payDate ? run.payDate : today);
  const [accountId, setAccountId] = useState('');
  const [reference, setReference] = useState('');
  const [errors, setErrors] = useState<{ date?: string; account?: string; reference?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const options = defaults.data?.accounts.payment ?? [];

  const submit = async () => {
    const next: typeof errors = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) next.date = 'Enter the date the salaries were paid';
    else if (date < run.payDate) next.date = `The payment cannot be dated before the pay date (${formatDate(run.payDate)})`;
    if (!accountId) next.account = 'Choose the bank or cash account the salaries were paid from';
    if (reference.trim().length > 100) next.reference = 'At most 100 characters';
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    setFailure(null);
    try {
      await onPay({ version: run.version, paymentDate: date, paidThroughAccountId: accountId, reference: reference.trim() || null });
    } catch (err) {
      setFailure(errorMessage(err));
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!pending) onOpenChange(o); }}>
      <DialogContent
        title={`Record payment of ${run.payrollNumber}`}
        description={`Pays the net pay of ${String(run.employeeCount)} employee${run.employeeCount === 1 ? '' : 's'}. Posts Dr ${run.payableAccount.name} / Cr the account it was paid from.`}
        footer={
          <>
            <Button variant="secondary" disabled={pending} onClick={() => { onOpenChange(false); }}>
              Cancel
            </Button>
            <Button loading={pending} disabled={defaults.isPending} onClick={() => void submit()}>
              Record payment
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-foreground">
            Net pay: <Money value={run.netTotal} className="font-semibold" />
          </p>
          {failure && <InlineAlert tone="danger" title="Not recorded">{failure}</InlineAlert>}
          {defaults.error && <InlineAlert tone="danger" title="Accounts could not be loaded">{errorMessage(defaults.error)}</InlineAlert>}
          <FormField label="Payment date" required error={errors.date}>
            {(f) => <Input {...f} type="date" min={run.payDate} value={date} onChange={(e) => { setDate(e.target.value); }} />}
          </FormField>
          <FormField label="Paid through" required error={errors.account} hint="The bank or cash account the salaries were paid from.">
            {(f) => (
              <NativeSelect {...f} value={accountId} onChange={(e) => { setAccountId(e.target.value); }} disabled={defaults.isPending}>
                <option value="">{defaults.isPending ? 'Loading accounts…' : 'Select a bank or cash account'}</option>
                {options.map((a) => (
                  <option key={a.id} value={a.id}>{accountLabel(a)}</option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          {defaults.data && options.length === 0 && (
            <InlineAlert tone="warning" title="No bank or cash account">
              Add a bank account in <Link to="/banking" className="font-medium text-accent underline">Banking</Link> or a cash account in the{' '}
              <Link to="/accounting/chart-of-accounts" className="font-medium text-accent underline">Chart of Accounts</Link> first.
            </InlineAlert>
          )}
          <FormField label="Reference" error={errors.reference} hint="Bank transfer or cheque reference, optional.">
            {(f) => <Input {...f} value={reference} maxLength={100} onChange={(e) => { setReference(e.target.value); }} autoComplete="off" />}
          </FormField>
        </div>
      </DialogContent>
    </Dialog>
  );
}
