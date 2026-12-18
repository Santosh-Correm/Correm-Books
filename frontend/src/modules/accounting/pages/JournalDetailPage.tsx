import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, unwrap } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { AuditTrail } from '@/components/common/audit-trail';
import { sourceLabel, sourcePath } from '@/components/common/source-links';
import { DescriptionList } from '@/components/data-display/description-list';
import { LedgerAmount, Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { ExternalLinkIcon, PrintIcon, ReverseIcon } from '@/constants/icons';
import { formatDate, formatDateTime, todayIso } from '@/utils/dates';
import { accountingApi, keys, MANUAL_JOURNAL, TAX_COMPONENTS, type JournalEntry } from '../api';
import { SourceCell } from '../components/LedgerTable';

/**
 * The entry that reverses this one, if any. The journal record has no
 * "reversed by" field (API gap), so we look among the entries of the same
 * source (documents) or, for manual journals, among manual journals on the
 * same account dated on or after this one (a reversal is never dated earlier).
 */
function useReversal(j: JournalEntry | undefined) {
  const firstAccount = j?.lines[0]?.account.id;
  const query = j
    ? j.source.id
      ? { sourceType: j.source.type, sourceId: j.source.id, pageSize: 200 }
      : { sourceType: j.source.type, ...(firstAccount ? { accountId: firstAccount } : {}), from: j.date, pageSize: 200 }
    : { pageSize: 1 };
  const q = useQuery({
    queryKey: keys.journalList(query),
    queryFn: ({ signal }) => accountingApi.listJournals(query, signal),
    enabled: !!j && !j.reversalOfId,
  });
  const found = j ? q.data?.items.find((e) => e.reversalOfId === j.id) : undefined;
  return { reversal: found, checked: q.isSuccess, complete: q.isSuccess && q.data.meta.total <= q.data.items.length, isPending: q.isPending && !!j && !j.reversalOfId };
}

function useContactNames(j: JournalEntry | undefined) {
  const { can } = useSession();
  const customerIds = [...new Set((j?.lines ?? []).map((l) => l.customerId).filter((x): x is string => !!x))];
  const vendorIds = [...new Set((j?.lines ?? []).map((l) => l.vendorId).filter((x): x is string => !!x))];
  const customers = useQueries({
    queries: customerIds.map((id) => ({
      queryKey: ['customers', id],
      queryFn: ({ signal }: { signal: AbortSignal }) => unwrap(api.GET('/api/v1/customers/{id}', { params: { path: { id } }, signal })),
      enabled: can('customers', 'view'),
      staleTime: 5 * 60_000,
    })),
  });
  const vendors = useQueries({
    queries: vendorIds.map((id) => ({
      queryKey: ['vendors', id],
      queryFn: ({ signal }: { signal: AbortSignal }) => unwrap(api.GET('/api/v1/vendors/{id}', { params: { path: { id } }, signal })),
      enabled: can('vendors', 'view'),
      staleTime: 5 * 60_000,
    })),
  });
  const names = new Map<string, string>();
  customers.forEach((q, i) => { const id = customerIds[i]; if (id && q.data) names.set(id, q.data.displayName); });
  vendors.forEach((q, i) => { const id = vendorIds[i]; if (id && q.data) names.set(id, q.data.displayName); });
  return names;
}

/** One journal entry: header, lines, where it came from, and (manual journals) the reverse action. */
export default function JournalDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.journal(id), queryFn: ({ signal }) => accountingApi.getJournal(id, signal) });
  const j = q.data;
  const original = useQuery({ queryKey: keys.journal(j?.reversalOfId ?? ''), queryFn: ({ signal }) => accountingApi.getJournal(j?.reversalOfId ?? '', signal), enabled: !!j?.reversalOfId });
  const rev = useReversal(j);
  const names = useContactNames(j);

  const [reversing, setReversing] = useState(false);
  const [revDate, setRevDate] = useState(todayIso());
  const [reason, setReason] = useState('');
  const [revError, setRevError] = useState<{ message: string; reversalId?: string } | null>(null);
  const [touched, setTouched] = useState(false);

  const reverse = useMutation({
    mutationFn: (v: { date: string; reason: string }) => accountingApi.reverseJournal(id, v),
    onSuccess: (r) => {
      qc.setQueryData(keys.journal(r.id), r);
      void qc.invalidateQueries({ queryKey: keys.journals });
      void qc.invalidateQueries({ queryKey: keys.accounts });
      void qc.invalidateQueries({ queryKey: keys.reports });
      void qc.invalidateQueries({ queryKey: keys.integrity });
      notify.success('Journal reversed', `Reversal entry #${r.entryNumber} posted on ${formatDate(r.date)}.`);
      setReversing(false);
    },
    onError: (err) => {
      const e = asApiError(err);
      const d = e.details as { reversalId?: unknown } | null;
      setRevError({ message: e.message, ...(d && typeof d.reversalId === 'string' ? { reversalId: d.reversalId } : {}) });
    },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error || !j) {
    return (
      <PageContainer>
        <PageHeader title="Journal entry" breadcrumbs={[{ label: 'Accounting' }, { label: 'Journals', to: '/accounting/journals' }, { label: 'Journal entry' }]} />
        <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
      </PageContainer>
    );
  }

  const isManual = j.source.type === MANUAL_JOURNAL;
  const docPath = isManual ? undefined : sourcePath(j.source.type, j.source.id);
  const reversed = rev.reversal;
  const canReverse = isManual && !j.reversalOfId && can('accounting', 'approve') && rev.checked && !reversed;
  const reasonError = touched && reason.trim().length < 3 ? 'Enter a reason of at least 3 characters.' : undefined;
  const dateError = touched && (!revDate || revDate < j.date) ? `The reversal cannot be dated before ${formatDate(j.date)}.` : undefined;
  const status = j.reversalOfId ? <StatusBadge status="reversed" label="Reversal entry" /> : reversed ? <StatusBadge status="reversed" /> : <StatusBadge status="posted" />;

  return (
    <PageContainer>
      <PageHeader
        title={`Journal #${j.entryNumber}`}
        documentTitle={`Journal #${j.entryNumber} · Journals`}
        breadcrumbs={[{ label: 'Accounting' }, { label: 'Journals', to: '/accounting/journals' }, { label: `#${j.entryNumber}` }]}
        status={status}
        description={`${sourceLabel(j.source.type)}${j.source.number ? ` ${j.source.number}` : ''} · ${formatDate(j.date)}`}
        actions={
          <>
            {docPath && (
              <Button variant="outline" asChild icon={<ExternalLinkIcon />}>
                <Link to={docPath}>Open {sourceLabel(j.source.type).toLowerCase()}</Link>
              </Button>
            )}
            <Button variant="outline" icon={<PrintIcon />} onClick={() => { window.print(); }}>
              Print
            </Button>
            {canReverse && (
              <Button
                variant="secondary"
                icon={<ReverseIcon />}
                onClick={() => { setRevDate(todayIso() < j.date ? j.date : todayIso()); setReason(''); setTouched(false); setRevError(null); setReversing(true); }}
              >
                Reverse
              </Button>
            )}
          </>
        }
      />

      <div className="space-y-6">
        {!isManual && !j.reversalOfId && (
          <InlineAlert tone="info" title="Posted by a document">
            This entry was posted automatically by {sourceLabel(j.source.type).toLowerCase()} {j.source.number ?? ''}. It cannot be reversed here: void or edit the document instead, and its journal is reversed with it.
            {docPath && <> <Link to={docPath} className="font-medium text-accent underline">Open the document</Link>.</>}
          </InlineAlert>
        )}
        {reversed && (
          <InlineAlert tone="warning" title="This entry has been reversed">
            Reversed by <Link to={`/accounting/journals/${reversed.id}`} className="font-medium text-accent underline">journal #{reversed.entryNumber}</Link> on {formatDate(reversed.date)}. Both entries stay in the ledger.
          </InlineAlert>
        )}
        {isManual && !j.reversalOfId && can('accounting', 'approve') && rev.checked && !reversed && !rev.complete && (
          <p className="text-xs text-muted-foreground">If this entry was already reversed, the server will refuse a second reversal.</p>
        )}

        <Card>
          <CardHeader title="Entry details" />
          <CardBody>
            <DescriptionList
              columns={3}
              items={[
                { label: 'Date', value: formatDate(j.date) },
                { label: 'Journal number', value: `#${j.entryNumber}` },
                { label: 'Transaction', value: <SourceCell source={j.source} journalId={j.id} /> },
                { label: 'Reference', value: j.reference },
                { label: 'Posted by', value: j.postedBy ?? 'System' },
                { label: 'Posted at', value: formatDateTime(j.postedAt) },
                ...(j.reversalOfId
                  ? [{ label: 'Reverses', value: <Link to={`/accounting/journals/${j.reversalOfId}`} className="text-accent hover:underline">{original.data ? `Journal #${original.data.entryNumber}` : 'The original entry'}</Link> }]
                  : []),
                { label: 'Notes', value: j.description ? <span className="whitespace-pre-line">{j.description}</span> : null, wide: true },
              ]}
            />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Lines" description={`${String(j.lines.length)} line${j.lines.length === 1 ? '' : 's'}. Debits equal credits in every entry.`} />
          <Table caption={`Lines of journal #${j.entryNumber}`}>
            <THead>
              <TR>
                <TH className="w-10">#</TH>
                <TH>Account</TH>
                <TH>Description</TH>
                <TH>Contact</TH>
                <TH>GST</TH>
                <TH numeric>Debit</TH>
                <TH numeric>Credit</TH>
              </TR>
            </THead>
            <TBody>
              {j.lines.map((l) => {
                const contactId = l.customerId ?? l.vendorId;
                const contactPath = l.customerId ? `/customers/${l.customerId}` : l.vendorId ? `/vendors/${l.vendorId}` : undefined;
                return (
                  <TR key={l.lineNumber}>
                    <TD className="text-muted-foreground tabular">{l.lineNumber}</TD>
                    <TD>
                      <Link to={`/accounting/chart-of-accounts/${l.account.id}`} className="font-medium text-accent hover:underline">
                        {l.account.name}
                      </Link>
                      {l.account.code && <span className="ml-2 font-mono text-xs text-muted-foreground">{l.account.code}</span>}
                    </TD>
                    <TD className="text-foreground-secondary">{l.description ?? ''}</TD>
                    <TD>
                      {contactId && contactPath ? (
                        <Link to={contactPath} className="text-accent hover:underline">
                          {names.get(contactId) ?? (l.customerId ? 'Customer' : 'Vendor')}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TD>
                    <TD>{l.taxComponent ? TAX_COMPONENTS.find((t) => t.value === l.taxComponent)?.label ?? l.taxComponent.toUpperCase() : <span className="text-muted-foreground">—</span>}</TD>
                    <TD numeric><LedgerAmount value={l.debit} /></TD>
                    <TD numeric><LedgerAmount value={l.credit} /></TD>
                  </TR>
                );
              })}
            </TBody>
            <TFoot>
              <TR>
                <TD colSpan={5}>Total</TD>
                <TD numeric><Money value={j.total} /></TD>
                <TD numeric><Money value={j.total} /></TD>
              </TR>
            </TFoot>
          </Table>
        </Card>

        <div className="print-hidden">
          <AuditTrail entityType="journal_entry" entityId={j.id} />
        </div>
      </div>

      <ConfirmDialog
        open={reversing}
        onOpenChange={(o) => { if (!o) setReversing(false); }}
        title={`Reverse journal #${j.entryNumber}?`}
        description="A new entry with every debit and credit swapped is posted on the date you choose. The original stays in the ledger; a reversal cannot itself be reversed."
        confirmLabel="Post reversal"
        pending={reverse.isPending}
        onConfirm={() => {
          setTouched(true);
          setRevError(null);
          if (reason.trim().length < 3 || !revDate || revDate < j.date) return;
          reverse.mutate({ date: revDate, reason: reason.trim() });
        }}
      >
        <div className="space-y-4">
          {revError && (
            <InlineAlert tone="danger" title="Not reversed">
              {revError.message}
              {revError.reversalId && <> <Link to={`/accounting/journals/${revError.reversalId}`} className="font-medium underline" onClick={() => { setReversing(false); }}>View the reversal</Link>.</>}
            </InlineAlert>
          )}
          <FormField label="Reversal date" required error={dateError} hint={`On or after ${formatDate(j.date)}, and after the lock date if one is set.`}>
            {(f) => <Input {...f} type="date" value={revDate} min={j.date} onChange={(e) => { setRevDate(e.target.value); }} />}
          </FormField>
          <FormField label="Reason" required error={reasonError} hint="Recorded on the reversal entry and in the audit history.">
            {(f) => <Textarea {...f} value={reason} maxLength={500} rows={3} onChange={(e) => { setReason(e.target.value); }} />}
          </FormField>
        </div>
      </ConfirmDialog>
    </PageContainer>
  );
}
