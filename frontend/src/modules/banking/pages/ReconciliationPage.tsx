import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, unwrap, unwrapEmpty } from '@/api/client';
import { ApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { sourceLabel, sourcePath } from '@/components/common/source-links';
import { LedgerAmount, Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NativeSelect } from '@/components/ui/input';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { DeleteIcon, EditIcon, MoreIcon, ReverseIcon, SuccessIcon, WarningIcon } from '@/constants/icons';
import { UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { formatDate, formatDateTime } from '@/utils/dates';
import { dec, formatMoney, sumAmounts, toAmount } from '@/utils/money';
import { bankKeys, useBankAccount, type Reconciliation, type ReconciliationLine } from '../api';
import { StartReconciliationDialog } from '../components/ReconciliationsTab';

type Show = 'all' | 'uncleared' | 'cleared';

/**
 * Reconciling an account against one bank statement (Zoho's "Reconcile"):
 * tick the transactions on the statement until opening balance + cleared
 * transactions equals the statement's closing balance, then complete.
 */
export default function ReconciliationPage() {
  const { id = '' } = useParams();
  const q = useQuery({
    queryKey: bankKeys.reconciliation(id),
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/bank-reconciliations/{id}', { params: { path: { id } }, signal })),
  });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  return <ReconcileView rec={q.data} />;
}

function ReconcileView({ rec }: { rec: Reconciliation }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const account = useBankAccount(rec.accountId);
  const siblings = useQuery({
    queryKey: bankKeys.reconciliations(rec.accountId),
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/bank-accounts/{accountId}/reconciliations', { params: { path: { accountId: rec.accountId } }, signal })),
    retry: false,
  });
  const inProgress = rec.status === 'in_progress';
  const serverCleared = rec.cleared.map((l) => l.journalLineId);

  // Local ticks; reset whenever the server's reconciliation changes (version or status).
  const serverKey = `${rec.id}:${String(rec.version)}:${rec.status}`;
  const [base, setBase] = useState(serverKey);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(serverCleared));
  if (base !== serverKey) {
    setBase(serverKey);
    setTicked(new Set(serverCleared));
  }
  const [show, setShow] = useState<Show>('all');
  const [confirm, setConfirm] = useState<'complete' | 'undo' | 'delete' | null>(null);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const lines: ReconciliationLine[] = [...rec.cleared, ...rec.uncleared].sort((a, b) => a.date.localeCompare(b.date) || a.entryNumber.localeCompare(b.entryNumber, undefined, { numeric: true }));
  const clearIds = [...ticked].filter((x) => !serverCleared.includes(x));
  const unclearIds = serverCleared.filter((x) => !ticked.has(x));
  const dirty = clearIds.length > 0 || unclearIds.length > 0;
  const tickedLines = lines.filter((l) => ticked.has(l.journalLineId));
  const clearedBalance = dirty ? toAmount(dec(rec.openingBalance).plus(sumAmounts(tickedLines.map((l) => l.amount)))) : rec.clearedBalance;
  const difference = dirty ? toAmount(dec(rec.statementEndingBalance).minus(clearedBalance)) : rec.difference;
  const balanced = dec(difference).isZero();
  const card = account.data?.kind === 'credit_card';

  const refresh = (r: Reconciliation) => {
    qc.setQueryData(bankKeys.reconciliation(r.id), r);
    // Reconciliation lists, the account's "last reconciled" and the overview.
    void qc.invalidateQueries({ queryKey: bankKeys.all });
  };
  const onFail = (err: unknown, title: string) => {
    const e = err instanceof ApiError ? err : null;
    if (e?.code === 'CONCURRENT_UPDATE') {
      setProblem('Someone else changed this reconciliation. It has been reloaded; check your ticks and try again.');
      void qc.invalidateQueries({ queryKey: bankKeys.reconciliation(rec.id) });
    } else {
      notify.error(err, title);
    }
    setConfirm(null);
  };

  const saveTicks = useMutation({
    mutationFn: () => unwrap(api.PUT('/api/v1/bank-reconciliations/{id}/lines', { params: { path: { id: rec.id } }, body: { version: rec.version, clear: clearIds, unclear: unclearIds } })),
    onSuccess: (r) => { refresh(r); notify.success('Progress saved'); },
    onError: (e) => { onFail(e, 'Could not save the ticked transactions'); },
  });
  const complete = useMutation({
    mutationFn: async () => {
      let current = rec;
      if (dirty) {
        current = await unwrap(api.PUT('/api/v1/bank-reconciliations/{id}/lines', { params: { path: { id: rec.id } }, body: { version: rec.version, clear: clearIds, unclear: unclearIds } }));
        refresh(current);
        if (!dec(current.difference).isZero()) throw new ApiError(422, 'BUSINESS_RULE_VIOLATION', `Your ticks were saved, but the difference is ${formatMoney(current.difference)}, so the reconciliation was not completed.`);
      }
      return unwrap(api.POST('/api/v1/bank-reconciliations/{id}/complete', { params: { path: { id: rec.id } }, body: { version: current.version } }));
    },
    onSuccess: (r) => { refresh(r); setConfirm(null); notify.success('Reconciliation completed', `${r.accountName} up to ${formatDate(r.statementDate)}`); },
    onError: (e) => { onFail(e, 'Could not complete the reconciliation'); },
  });
  const undo = useMutation({
    mutationFn: () => unwrap(api.POST('/api/v1/bank-reconciliations/{id}/undo', { params: { path: { id: rec.id } }, body: { version: rec.version } })),
    onSuccess: (r) => { refresh(r); setConfirm(null); notify.success('Reconciliation reopened'); },
    onError: (e) => { onFail(e, 'Could not undo the reconciliation'); },
  });
  const remove = useMutation({
    mutationFn: () => unwrapEmpty(api.DELETE('/api/v1/bank-reconciliations/{id}', { params: { path: { id: rec.id } } })),
    onSuccess: () => {
      qc.removeQueries({ queryKey: bankKeys.reconciliation(rec.id) });
      void qc.invalidateQueries({ queryKey: bankKeys.reconciliations(rec.accountId) });
      notify.success('Reconciliation deleted');
      void navigate(`/banking/accounts/${rec.accountId}?tab=reconciliations`, { replace: true });
    },
    onError: (e) => { onFail(e, 'Could not delete the reconciliation'); },
  });

  const latestCompleted = siblings.data?.find((r) => r.status === 'completed');
  const otherInProgress = siblings.data?.some((r) => r.status === 'in_progress' && r.id !== rec.id) ?? false;
  const undoBlocked = rec.status === 'completed' && siblings.data ? (latestCompleted?.id !== rec.id ? 'Only the latest completed reconciliation of the account can be undone.' : otherInProgress ? 'Finish or delete the reconciliation in progress first.' : null) : null;

  const visible = lines.filter((l) => (show === 'all' ? true : show === 'cleared' ? ticked.has(l.journalLineId) : !ticked.has(l.journalLineId)));
  const allVisibleTicked = visible.length > 0 && visible.every((l) => ticked.has(l.journalLineId));
  const someVisibleTicked = visible.some((l) => ticked.has(l.journalLineId));
  const canTick = inProgress && can('banking', 'edit');
  const toggle = (lineId: string, on: boolean) => {
    setTicked((s) => {
      const n = new Set(s);
      if (on) n.add(lineId);
      else n.delete(lineId);
      return n;
    });
  };

  return (
    <PageContainer>
      <UnsavedChangesGuard when={dirty && !complete.isPending} />
      <PageHeader
        title={`Reconcile ${rec.accountName}`}
        documentTitle={`Reconciliation ${formatDate(rec.statementDate)} · ${rec.accountName}`}
        breadcrumbs={[{ label: 'Banking', to: '/banking' }, { label: rec.accountName, to: `/banking/accounts/${rec.accountId}?tab=reconciliations` }, { label: `Statement of ${formatDate(rec.statementDate)}` }]}
        status={<StatusBadge status={rec.status} label={inProgress ? 'In progress' : 'Reconciled'} />}
        description={rec.completedAt ? `Completed ${formatDateTime(rec.completedAt)}${rec.completedBy ? ` by ${rec.completedBy}` : ''}` : `Statement up to ${formatDate(rec.statementDate)}. Tick each transaction that appears on the statement.`}
        actions={
          inProgress ? (
            <>
              {can('banking', 'edit') && (
                <Button variant="outline" disabled={!dirty} loading={saveTicks.isPending} onClick={() => { setProblem(null); saveTicks.mutate(); }}>
                  Save progress
                </Button>
              )}
              {can('banking', 'approve') && (
                <Button icon={<SuccessIcon />} disabled={!balanced || saveTicks.isPending} onClick={() => { setProblem(null); setConfirm('complete'); }}>
                  Complete reconciliation
                </Button>
              )}
              {(can('banking', 'edit') || can('banking', 'delete')) && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="icon" aria-label="More reconciliation actions">
                      <MoreIcon aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    {can('banking', 'edit') && <DropdownMenuItem onSelect={() => { setEditing(true); }}><EditIcon aria-hidden="true" /> Edit statement details</DropdownMenuItem>}
                    {can('banking', 'delete') && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem destructive onSelect={() => { setConfirm('delete'); }}><DeleteIcon aria-hidden="true" /> Delete reconciliation</DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>
          ) : (
            can('banking', 'approve') && (
              <Button variant="outline" icon={<ReverseIcon />} disabled={!!undoBlocked} title={undoBlocked ?? undefined} onClick={() => { setConfirm('undo'); }}>
                Undo reconciliation
              </Button>
            )
          )
        }
      />

      {undoBlocked && <InlineAlert tone="info" className="mb-4">{undoBlocked}</InlineAlert>}
      {problem && <InlineAlert tone="danger" className="mb-4" title="Not saved">{problem}</InlineAlert>}

      <h2 className="sr-only">Balances</h2>
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label={card ? 'Statement amount owed' : 'Statement closing balance'} value={<Money value={rec.statementEndingBalance} signed />} hint={`On ${formatDate(rec.statementDate)}`} />
        <StatTile label="Opening balance" value={<Money value={rec.openingBalance} signed />} hint="Closing balance of the previous reconciliation" empty={dec(rec.openingBalance).isZero()} />
        <StatTile label={dirty ? 'Cleared balance (preview)' : 'Cleared balance'} value={<Money value={clearedBalance} signed />} hint={`Opening + ${String(ticked.size)} ticked transaction${ticked.size === 1 ? '' : 's'}`} />
        <div className={balanced ? 'rounded-lg border border-success/40 bg-success-soft p-4' : 'rounded-lg border border-warning/40 bg-warning-soft p-4'} role="status" aria-live="polite">
          <span className="flex items-center gap-2 text-[15px] text-foreground-secondary">
            {balanced ? <SuccessIcon className="size-4 text-success" aria-hidden="true" /> : <WarningIcon className="size-4 text-warning" aria-hidden="true" />}
            {dirty ? 'Difference (preview, not saved)' : 'Difference'}
          </span>
          <span className="mt-2 block text-2xl font-semibold text-foreground tabular"><Money value={difference} /></span>
          <span className="mt-1 block text-xs text-foreground-secondary">{balanced ? 'Balanced: statement closing balance equals the cleared balance.' : 'Statement closing balance − cleared balance. Must be zero to complete.'}</span>
        </div>
      </div>

      <Card>
        <CardHeader
          title={inProgress ? 'Transactions up to the statement date' : 'Cleared transactions'}
          description={inProgress ? `${String(lines.length)} transaction${lines.length === 1 ? '' : 's'} on this account not cleared in an earlier reconciliation.` : `${String(rec.cleared.length)} transaction${rec.cleared.length === 1 ? '' : 's'} cleared in this reconciliation.`}
          action={
            inProgress && (
              <NativeSelect aria-label="Show transactions" className="h-8 w-auto" value={show} onChange={(e) => { setShow(e.target.value as Show); }}>
                <option value="all">All</option>
                <option value="uncleared">Not ticked</option>
                <option value="cleared">Ticked</option>
              </NativeSelect>
            )
          }
        />
        <CardBody className="px-0 pb-0">
          {visible.length === 0 ? (
            <EmptyState
              className="py-8"
              title={lines.length === 0 ? 'No transactions to reconcile' : 'Nothing to show'}
              description={lines.length === 0 ? 'There are no ledger transactions on this account up to the statement date. Record or categorise the statement lines first.' : 'Change the filter to see the other transactions.'}
            />
          ) : (
            <Table caption={`Transactions for the reconciliation of ${rec.accountName}, statement of ${formatDate(rec.statementDate)}`}>
              <THead>
                <TR>
                  <TH className="w-10">
                    {canTick ? (
                      <Checkbox
                        aria-label={allVisibleTicked ? 'Untick all shown transactions' : 'Tick all shown transactions'}
                        checked={allVisibleTicked ? true : someVisibleTicked ? 'indeterminate' : false}
                        onCheckedChange={(v) => { setTicked((s) => { const n = new Set(s); for (const l of visible) { if (v) n.add(l.journalLineId); else n.delete(l.journalLineId); } return n; }); }}
                      />
                    ) : (
                      <span className="sr-only">Cleared</span>
                    )}
                  </TH>
                  <TH>Date</TH>
                  <TH>Entry</TH>
                  <TH>Source</TH>
                  <TH>Description</TH>
                  <TH numeric>{card ? 'Payments (debit)' : 'Deposits (debit)'}</TH>
                  <TH numeric>{card ? 'Charges (credit)' : 'Withdrawals (credit)'}</TH>
                </TR>
              </THead>
              <TBody>
                {visible.map((l) => {
                  const on = ticked.has(l.journalLineId);
                  const path = sourcePath(l.source.type, l.source.id);
                  const label = `${formatDate(l.date)} ${l.entryNumber} ${formatMoney(dec(l.debit).isZero() ? l.credit : l.debit)}`;
                  return (
                    <TR key={l.journalLineId} className={on ? 'bg-success-soft/40' : undefined}>
                      <TD>
                        {canTick ? (
                          <Checkbox aria-label={`Cleared: ${label}`} checked={on} onCheckedChange={(v) => { toggle(l.journalLineId, v); }} />
                        ) : on ? (
                          <SuccessIcon className="size-4 text-success" aria-label="Cleared" />
                        ) : (
                          <span className="sr-only">Not cleared</span>
                        )}
                      </TD>
                      <TD className="whitespace-nowrap">{formatDate(l.date)}</TD>
                      <TD>{can('accounting', 'view') ? <Link to={`/accounting/journals/${l.journalEntryId}`} className="text-accent hover:underline">{l.entryNumber}</Link> : l.entryNumber}</TD>
                      <TD>
                        {sourceLabel(l.source.type)}
                        {l.source.number && (path ? <> · <Link to={path} className="text-accent hover:underline">{l.source.number}</Link></> : ` · ${l.source.number}`)}
                      </TD>
                      <TD className="max-w-72">
                        <span className="line-clamp-2">{l.description ?? '—'}</span>
                        {l.reference && <span className="block text-xs text-muted-foreground">Ref {l.reference}</span>}
                      </TD>
                      <TD numeric><LedgerAmount value={l.debit} /></TD>
                      <TD numeric><LedgerAmount value={l.credit} /></TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </CardBody>
      </Card>

      <ConfirmDialog
        open={confirm === 'complete'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title="Complete this reconciliation?"
        description={`${dirty ? 'Your ticks are saved first. ' : ''}The ${String(ticked.size)} ticked transaction${ticked.size === 1 ? '' : 's'} are marked reconciled up to ${formatDate(rec.statementDate)}. Reconciled transactions cannot be voided or changed until this reconciliation is undone.`}
        confirmLabel="Complete"
        tone="primary"
        pending={complete.isPending}
        onConfirm={() => { complete.mutate(); }}
      />
      <ConfirmDialog
        open={confirm === 'undo'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title="Undo this reconciliation?"
        description="It goes back to in progress with its ticks kept, and its transactions can be changed again. Complete it again when you are done."
        confirmLabel="Undo reconciliation"
        pending={undo.isPending}
        onConfirm={() => { undo.mutate(); }}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title="Delete this reconciliation?"
        description="The reconciliation in progress and its ticks are removed. Transactions in the books do not change."
        confirmLabel="Delete"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
      {inProgress && (
        <StartReconciliationDialog
          account={{ accountId: rec.accountId, name: rec.accountName, kind: account.data?.kind ?? 'bank' }}
          existing={rec}
          open={editing}
          onOpenChange={setEditing}
          onSaved={refresh}
        />
      )}
    </PageContainer>
  );
}
