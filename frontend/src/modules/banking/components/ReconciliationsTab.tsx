import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { z } from 'zod';
import { api, unwrap } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AddIcon, BalanceIcon } from '@/constants/icons';
import { formatDate, formatDateTime, todayIso } from '@/utils/dates';
import { bankKeys, type BankAccount, type Reconciliation } from '../api';

/** Reconciliations of one account, latest first, with the way to start the next one. */
export function ReconciliationsTab({ account }: { account: BankAccount }) {
  const { can } = useSession();
  const [starting, setStarting] = useState(false);
  const q = useQuery({
    queryKey: bankKeys.reconciliations(account.accountId),
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/bank-accounts/{accountId}/reconciliations', { params: { path: { accountId: account.accountId } }, signal })),
  });
  const inProgress = q.data?.find((r) => r.status === 'in_progress');
  return (
    <Card>
      <CardHeader
        title="Reconciliations"
        description="Tick the transactions that appear on the bank's statement until the cleared balance equals the statement's closing balance."
        action={
          inProgress ? (
            <Button asChild icon={<BalanceIcon />}>
              <Link to={`/banking/reconciliations/${inProgress.id}`}>Continue reconciliation</Link>
            </Button>
          ) : (
            can('banking', 'create') && q.data && <Button icon={<AddIcon />} onClick={() => { setStarting(true); }}>Reconcile</Button>
          )
        }
      />
      <CardBody className="px-0 pb-0">
        {account.lastReconciled && (
          <p className="px-5 pb-3 text-sm text-foreground-secondary">
            Last reconciled up to {formatDate(account.lastReconciled.statementDate)} at <Money value={account.lastReconciled.balance} />.
          </p>
        )}
        {q.isPending && <div className="px-5 pb-5"><Skeleton className="h-20 w-full" /></div>}
        {q.error && <div className="px-5 pb-5"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></div>}
        {q.data?.length === 0 && (
          <EmptyState
            icon={<BalanceIcon />}
            title="Not reconciled yet"
            description="Start with the closing balance and date of your latest bank statement."
            className="py-8"
            action={can('banking', 'create') && <Button variant="secondary" icon={<AddIcon />} onClick={() => { setStarting(true); }}>Reconcile</Button>}
          />
        )}
        {q.data && q.data.length > 0 && (
          <Table caption={`Reconciliations of ${account.name}`}>
            <THead>
              <TR>
                <TH>Statement date</TH>
                <TH numeric>Opening balance</TH>
                <TH numeric>Closing balance</TH>
                <TH>Status</TH>
                <TH>Completed</TH>
                <TH><span className="sr-only">Open</span></TH>
              </TR>
            </THead>
            <TBody>
              {q.data.map((r) => (
                <TR key={r.id}>
                  <TD>{formatDate(r.statementDate)}</TD>
                  <TD numeric><Money value={r.openingBalance} /></TD>
                  <TD numeric><Money value={r.statementEndingBalance} /></TD>
                  <TD><StatusBadge status={r.status} label={r.status === 'in_progress' ? 'In progress' : 'Reconciled'} /></TD>
                  <TD>{r.completedAt ? `${formatDateTime(r.completedAt)}${r.completedBy ? ` · ${r.completedBy}` : ''}` : '—'}</TD>
                  <TD className="text-right">
                    <Link to={`/banking/reconciliations/${r.id}`} className="font-medium text-accent hover:underline">
                      {r.status === 'in_progress' ? 'Continue' : 'View'}<span className="sr-only"> reconciliation of {formatDate(r.statementDate)}</span>
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardBody>
      <StartReconciliationDialog account={account} open={starting} onOpenChange={setStarting} />
    </Card>
  );
}

const signedAmount = z.string().trim().regex(/^-?(0|[1-9]\d{0,14})(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimals (minus sign allowed), without commas');
const statementSchema = z.object({
  statementDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the statement date'),
  statementEndingBalance: signedAmount,
});
type StatementValues = z.infer<typeof statementSchema>;

/** Start a reconciliation (POST) or change the date / closing balance of one in progress (PUT). */
export function StartReconciliationDialog({ account, open, onOpenChange, existing, onSaved }: { account: Pick<BankAccount, 'accountId' | 'name' | 'kind'>; open: boolean; onOpenChange: (o: boolean) => void; existing?: Reconciliation; onSaved?: (r: Reconciliation) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <StatementForm account={account} existing={existing} onClose={() => { onOpenChange(false); }} onSaved={onSaved} />}
    </Dialog>
  );
}

function StatementForm({ account, existing, onClose, onSaved }: { account: Pick<BankAccount, 'accountId' | 'name' | 'kind'>; existing: Reconciliation | undefined; onClose: () => void; onSaved: ((r: Reconciliation) => void) | undefined }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, setError, formState: { errors } } = useForm<StatementValues>({
    resolver: zodResolver(statementSchema),
    defaultValues: { statementDate: existing?.statementDate ?? todayIso(), statementEndingBalance: existing?.statementEndingBalance ?? '' },
  });
  const save = useMutation({
    mutationFn: (v: StatementValues) =>
      existing
        ? unwrap(api.PUT('/api/v1/bank-reconciliations/{id}', { params: { path: { id: existing.id } }, body: { version: existing.version, statementDate: v.statementDate, statementEndingBalance: v.statementEndingBalance } }))
        : unwrap(api.POST('/api/v1/bank-accounts/{accountId}/reconciliations', { params: { path: { accountId: account.accountId } }, body: v })),
    onSuccess: (r) => {
      qc.setQueryData(bankKeys.reconciliation(r.id), r);
      void qc.invalidateQueries({ queryKey: bankKeys.reconciliations(account.accountId) });
      notify.success(existing ? 'Statement details changed' : 'Reconciliation started');
      onClose();
      if (onSaved) onSaved(r);
      else void navigate(`/banking/reconciliations/${r.id}`);
    },
    onError: (err) => {
      const e = asApiError(err);
      const n = applyServerErrors(err, setError);
      setFormError(e.code === 'CONCURRENT_UPDATE' ? 'Someone else changed this reconciliation. Close this window and reload the page.' : n > 0 ? 'Some details need attention.' : e.message);
    },
  });
  const card = account.kind === 'credit_card';
  return (
    <DialogContent
      title={existing ? 'Statement details' : `Reconcile ${account.name}`}
      description={existing ? 'Change the statement date or closing balance of this reconciliation.' : 'Enter the closing date and balance printed on the bank statement you are reconciling against.'}
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button type="submit" form="reconciliation-form" loading={save.isPending}>{existing ? 'Save' : 'Start reconciling'}</Button>
        </>
      }
    >
      <form id="reconciliation-form" noValidate className="space-y-4" onSubmit={(e) => void handleSubmit((v) => { setFormError(null); save.mutate(v); })(e)}>
        {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}
        <FormField label="Statement end date" required error={errors.statementDate?.message} hint="Transactions up to this date can be ticked.">
          {(f) => <Input {...f} type="date" {...register('statementDate')} />}
        </FormField>
        <FormField
          label={card ? 'Closing balance owed (₹)' : 'Closing balance (₹)'}
          required
          error={errors.statementEndingBalance?.message}
          hint={card ? 'The amount owed on the card statement.' : 'Money in the account at the end of the statement; use a minus sign for an overdraft.'}
        >
          {(f) => <Input {...f} {...register('statementEndingBalance')} inputMode="decimal" className="tabular" autoComplete="off" />}
        </FormField>
      </form>
    </DialogContent>
  );
}
