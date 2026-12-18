import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, unwrap } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { AuditTrail } from '@/components/common/audit-trail';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { VoidIcon } from '@/constants/icons';
import { formatDate, formatDateTime } from '@/utils/dates';
import { formatMoney } from '@/utils/money';
import { bankKeys, useAccountNames, useBankAccounts, type BankTransfer } from '../api';

/** One transfer between own accounts, with void (reverses its posting). */
export default function TransferDetailPage() {
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: bankKeys.transfer(id), queryFn: ({ signal }) => unwrap(api.GET('/api/v1/bank-transfers/{id}', { params: { path: { id } }, signal })) });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  return <TransferView t={q.data} />;
}

function TransferView({ t }: { t: BankTransfer }) {
  const { can } = useSession();
  const name = useAccountNames();
  const banks = useBankAccounts();
  const [voiding, setVoiding] = useState(false);
  const isBanking = (accountId: string) => banks.data?.some((a) => a.accountId === accountId) ?? false;
  const account = (accountId: string) => {
    const label = name(accountId) ?? 'Account';
    return isBanking(accountId) ? <Link to={`/banking/accounts/${accountId}`} className="text-accent hover:underline">{label}</Link> : label;
  };
  const voided = t.status === 'void';
  const title = `Transfer of ${formatMoney(t.amount)}`;
  return (
    <PageContainer width="narrow">
      <PageHeader
        title={title}
        documentTitle={`${title} · Transfers`}
        breadcrumbs={[{ label: 'Banking', to: '/banking' }, { label: 'Transfers', to: '/banking/transfers' }, { label: formatDate(t.transferDate) }]}
        status={<StatusBadge status={t.status} label={voided ? 'Void' : 'Posted'} />}
        description={`${name(t.fromAccountId) ?? 'Account'} → ${name(t.toAccountId) ?? 'Account'} on ${formatDate(t.transferDate)}`}
        actions={
          !voided && can('banking', 'approve') && (
            <Button variant="outline" icon={<VoidIcon />} onClick={() => { setVoiding(true); }}>
              Void
            </Button>
          )
        }
      />
      {voided && (
        <InlineAlert tone="warning" className="mb-6" title="This transfer is void">
          Voided {formatDateTime(t.voidedAt)}. {t.voidReason ? `Reason: ${t.voidReason}` : ''} Its posting was reversed on the transfer date.
        </InlineAlert>
      )}
      <div className="space-y-6">
        <Card>
          <CardHeader title="Details" />
          <CardBody>
            <DescriptionList
              items={[
                { label: 'Date', value: formatDate(t.transferDate) },
                { label: 'Amount', value: <Money value={t.amount} /> },
                { label: 'From (credited)', value: account(t.fromAccountId) },
                { label: 'To (debited)', value: account(t.toAccountId) },
                { label: 'Reference', value: t.reference },
                { label: 'Status', value: voided ? 'Void' : 'Posted to the ledger' },
                { label: 'Description', value: t.description, wide: true },
              ]}
            />
          </CardBody>
        </Card>
        <AuditTrail entityType="bank_transfer" entityId={t.id} />
      </div>
      <VoidDialog t={t} open={voiding} onOpenChange={setVoiding} />
    </PageContainer>
  );
}

function VoidDialog({ t, open, onOpenChange }: { t: BankTransfer; open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient();
  const reasonId = useId();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/bank-transfers/{id}/void', { params: { path: { id: t.id } }, body: { reason: reason.trim() } })),
    onSuccess: (v) => {
      qc.setQueryData(bankKeys.transfer(v.id), v);
      void qc.invalidateQueries({ queryKey: bankKeys.transfers });
      void qc.invalidateQueries({ queryKey: bankKeys.all });
      void qc.invalidateQueries({ queryKey: bankKeys.lines });
      void qc.invalidateQueries({ queryKey: ['accounts'] });
      notify.success('Transfer voided');
      setReason('');
      onOpenChange(false);
    },
    onError: (err) => { setError(asApiError(err).message); },
  });
  const close = (o: boolean) => { if (!o) { setError(null); setReason(''); } onOpenChange(o); };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={close}
      title="Void this transfer?"
      description={`The posting of ${formatMoney(t.amount)} is reversed on ${formatDate(t.transferDate)}. A statement line explained by this transfer goes back to review. A transfer cleared in a completed reconciliation cannot be voided until that reconciliation is undone.`}
      confirmLabel="Void transfer"
      pending={run.isPending}
      onConfirm={() => {
        if (reason.trim().length < 3) { setError('Give a reason of at least 3 characters.'); return; }
        setError(null);
        run.mutate();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={reasonId} required>Reason</Label>
        <Textarea
          id={reasonId}
          value={reason}
          onChange={(e) => { setReason(e.target.value); }}
          rows={3}
          maxLength={500}
          aria-required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${reasonId}-error` : undefined}
        />
        {error && <p id={`${reasonId}-error`} className="text-xs font-medium text-danger">{error}</p>}
      </div>
    </ConfirmDialog>
  );
}
