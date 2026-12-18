import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { AttachmentsPanel } from '@/components/common/attachments-panel';
import { AuditTrail } from '@/components/common/audit-trail';
import { DocumentTotals } from '@/components/common/document-lines';
import { DescriptionList } from '@/components/data-display/description-list';
import { LedgerAmount, Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { useGstStates } from '@/components/forms/entity-selects';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApproveIcon, DeleteIcon, EditIcon, ExternalLinkIcon, MoreIcon, PaymentIcon, RejectIcon, SendIcon, VoidIcon } from '@/constants/icons';
import { formatDate, formatDateTime } from '@/utils/dates';
import { dec, formatPercent, sumAmounts } from '@/utils/money';
import {
  accountName, canApprove, canDeleteExpense, canReject, canSubmit, canVoid, EDITABLE_STATUSES, expenseApi, expenseJournals, expenseKeys, useAccountsById,
  type Expense, type ReimburseBody,
} from '../api';
import { ReasonDialog, ReimburseDialog } from '../components/workflow-dialogs';

const dash = <span className="text-muted-foreground">—</span>;
type DialogKind = 'approve' | 'reject' | 'reimburse' | 'voidReimbursement' | 'void' | 'delete' | null;

/** One expense: amounts from the backend, its approval workflow, receipts, ledger entries and history. */
export default function ExpenseDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState('overview');
  const [dialog, setDialog] = useState<DialogKind>(null);
  // Off once deleted, so the record is not fetched again (404) while the page unmounts.
  const [deleted, setDeleted] = useState(false);
  const q = useQuery({ queryKey: expenseKeys.one(id), queryFn: ({ signal }) => expenseApi.get(id, signal), enabled: !deleted });
  const accounts = useAccountsById();
  const states = useGstStates();

  const done = (e: Expense, message: string) => {
    qc.setQueryData(expenseKeys.one(e.id), e);
    void qc.invalidateQueries({ queryKey: ['expenses', 'list'] });
    void qc.invalidateQueries({ queryKey: expenseKeys.journals(e.id) });
    notify.success(message, e.expenseNumber);
    setDialog(null);
  };
  const failed = (err: unknown, title: string) => {
    const e = asApiError(err);
    notify.error(err, title);
    // The expense changed elsewhere (or its status moved on): show the current state.
    if (e.code === 'CONCURRENT_UPDATE' || e.code === 'INVALID_STATE_TRANSITION' || e.status === 409) void q.refetch();
  };

  const submit = useMutation({ mutationFn: (e: Expense) => expenseApi.submit(e.id, e.version), onSuccess: (e) => { done(e, 'Expense submitted for approval'); }, onError: (err) => { failed(err, 'Could not submit the expense'); } });
  const approve = useMutation({ mutationFn: (e: Expense) => expenseApi.approve(e.id, e.version), onSuccess: (e) => { done(e, 'Expense approved and posted to the ledger'); }, onError: (err) => { failed(err, 'Could not approve the expense'); setDialog(null); } });
  const reject = useMutation({ mutationFn: ({ e, reason }: { e: Expense; reason: string }) => expenseApi.reject(e.id, e.version, reason), onSuccess: (e) => { done(e, 'Expense rejected'); }, onError: (err) => { failed(err, 'Could not reject the expense'); setDialog(null); } });
  const reimburse = useMutation({
    mutationFn: ({ body, key }: { body: ReimburseBody; key: string }) => expenseApi.reimburse(id, body, key),
    onSuccess: (e) => { done(e, 'Reimbursement recorded'); },
    // The dialog shows the failure and keeps the key for a retry; refresh in case the first request did go through.
    onError: () => { void q.refetch(); },
  });
  const voidReimbursement = useMutation({ mutationFn: (reason: string) => expenseApi.voidReimbursement(id, reason), onSuccess: (e) => { done(e, 'Reimbursement voided'); }, onError: (err) => { failed(err, 'Could not void the reimbursement'); setDialog(null); } });
  const voidExpense = useMutation({ mutationFn: (reason: string) => expenseApi.void(id, reason), onSuccess: (e) => { done(e, 'Expense voided'); }, onError: (err) => { failed(err, 'Could not void the expense'); setDialog(null); } });
  const remove = useMutation({
    mutationFn: () => expenseApi.remove(id),
    onSuccess: () => {
      notify.success('Expense deleted');
      setDeleted(true);
      void qc.invalidateQueries({ queryKey: ['expenses', 'list'] });
      void Promise.resolve(navigate('/expenses', { replace: true })).then(() => { qc.removeQueries({ queryKey: expenseKeys.one(id) }); });
    },
    onError: (err) => { failed(err, 'Could not delete the expense'); setDialog(null); },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const e = q.data;
  const s = e.status;
  const employeePaid = e.paidBy === 'employee';
  const account = (accId: string | null | undefined): ReactNode => {
    if (!accId) return dash;
    const name = accountName(accounts.data?.get(accId));
    if (name) return name;
    return can('accounting', 'view') ? dash : <span className="text-muted-foreground">Hidden (needs Accounting view permission)</span>;
  };
  const stateName = (code: string | null) => (code ? `${code} · ${states.data?.find((x) => x.code === code)?.name ?? ''}` : null);

  const busy = submit.isPending || approve.isPending || reject.isPending || reimburse.isPending || voidReimbursement.isPending || voidExpense.isPending || remove.isPending;
  const mayEdit = EDITABLE_STATUSES.has(s) && can('expenses', 'edit');
  const maySubmit = canSubmit(s) && can('expenses', 'create');
  const mayApprove = canApprove(s) && can('expenses', 'approve');
  const mayReject = canReject(s) && can('expenses', 'approve');
  const mayReimburse = s === 'approved' && employeePaid && can('expenses', 'approve');
  const mayVoidReimbursement = s === 'reimbursed' && can('expenses', 'approve');
  const mayVoid = canVoid(s) && can('expenses', 'approve');
  const mayDelete = canDeleteExpense(s) && can('expenses', 'delete');
  const moreItems = mayVoid || mayVoidReimbursement || mayDelete;
  const taxTotal = sumAmounts([e.cgstTotal, e.sgstTotal, e.igstTotal]);

  return (
    <PageContainer>
      <PageHeader
        title={e.expenseNumber}
        documentTitle={`${e.expenseNumber} · Expenses`}
        breadcrumbs={[{ label: 'Expenses', to: '/expenses' }, { label: e.expenseNumber }]}
        status={<StatusBadge status={s} />}
        description={`${formatDate(e.expenseDate)} · ${employeePaid ? `Paid by ${e.employeeName ?? 'an employee'}` : 'Paid by the company'}${e.vendor ? ` · ${e.vendor.displayName}` : ''}`}
        actions={
          <>
            {maySubmit && (
              <Button icon={<SendIcon />} loading={submit.isPending} disabled={busy} onClick={() => { submit.mutate(e); }}>
                {s === 'rejected' ? 'Submit again' : 'Submit for approval'}
              </Button>
            )}
            {mayApprove && (
              <Button variant={maySubmit ? 'secondary' : 'primary'} icon={<ApproveIcon />} disabled={busy} onClick={() => { setDialog('approve'); }}>
                Approve
              </Button>
            )}
            {mayReject && (
              <Button variant="secondary" icon={<RejectIcon />} disabled={busy} onClick={() => { setDialog('reject'); }}>
                Reject
              </Button>
            )}
            {mayReimburse && (
              <Button icon={<PaymentIcon />} disabled={busy} onClick={() => { setDialog('reimburse'); }}>
                Record reimbursement
              </Button>
            )}
            {mayEdit && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`/expenses/${e.id}/edit`}>Edit</Link>
              </Button>
            )}
            {moreItems && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More expense actions" disabled={busy}>
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>{e.expenseNumber}</DropdownMenuLabel>
                  {mayVoidReimbursement && (
                    <DropdownMenuItem onSelect={() => { setDialog('voidReimbursement'); }}>
                      <VoidIcon aria-hidden="true" /> Void reimbursement
                    </DropdownMenuItem>
                  )}
                  {mayVoid && (
                    <DropdownMenuItem destructive onSelect={() => { setDialog('void'); }}>
                      <VoidIcon aria-hidden="true" /> Void expense
                    </DropdownMenuItem>
                  )}
                  {mayDelete && (
                    <>
                      {(mayVoid || mayVoidReimbursement) && <DropdownMenuSeparator />}
                      <DropdownMenuItem destructive onSelect={() => { setDialog('delete'); }}>
                        <DeleteIcon aria-hidden="true" /> Delete
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      <div className="mb-6 space-y-3">
        {s === 'rejected' && (
          <InlineAlert tone="danger" title={`Rejected${e.rejectedAt ? ` on ${formatDateTime(e.rejectedAt)}` : ''}`}>
            {e.rejectionReason ?? 'No reason was given.'} {mayEdit ? 'Edit it and submit it again, or delete it.' : ''}
          </InlineAlert>
        )}
        {s === 'submitted' && (
          <InlineAlert tone="info" title="Waiting for approval">
            {can('expenses', 'approve') ? 'Approve it to post it to the ledger, or reject it with a reason.' : 'Someone with approval rights will approve or reject it.'}
          </InlineAlert>
        )}
        {s === 'approved' && employeePaid && (
          <InlineAlert tone="warning" title={`Not yet reimbursed to ${e.employeeName ?? 'the employee'}`}>
            The amount is owed to the employee (Employee Reimbursements) until a reimbursement is recorded.
          </InlineAlert>
        )}
        {s === 'reimbursed' && can('expenses', 'approve') && (
          <InlineAlert tone="info">To void this expense, void its reimbursement first.</InlineAlert>
        )}
        {s === 'void' && (
          <InlineAlert tone="warning" title={`Void${e.voidedAt ? ` since ${formatDateTime(e.voidedAt)}` : ''}`}>
            {e.voidReason ? `Reason: ${e.voidReason}. ` : ''}Its ledger posting was reversed on the expense date.
          </InlineAlert>
        )}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Expense sections" className="print-hidden">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          {can('accounting', 'view') && <TabsTrigger value="journal">Journal</TabsTrigger>}
          <TabsTrigger value="files">Receipts</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <Card>
                <CardHeader title="Details" />
                <CardBody>
                  <DescriptionList
                    items={[
                      { label: 'Expense date', value: formatDate(e.expenseDate) },
                      { label: 'Paid by', value: employeePaid ? `Employee · ${e.employeeName ?? ''}` : 'Company' },
                      ...(employeePaid ? [] : [{ label: 'Paid through', value: account(e.paidThroughAccountId) }]),
                      { label: 'Vendor', value: e.vendor ? (can('vendors', 'view') ? <Link to={`/vendors/${e.vendor.id}`} className="text-accent hover:underline">{e.vendor.displayName}</Link> : e.vendor.displayName) : dash },
                      {
                        label: 'Customer',
                        value: e.customer ? (
                          <span className="flex flex-wrap items-center gap-1.5">
                            {can('customers', 'view') ? <Link to={`/customers/${e.customer.id}`} className="text-accent hover:underline">{e.customer.displayName}</Link> : e.customer.displayName}
                            {e.billable && <Badge tone="accent">Billable</Badge>}
                          </span>
                        ) : dash,
                      },
                      { label: 'Reference', value: e.reference ?? dash },
                      { label: 'Source of supply', value: stateName(e.sourceOfSupply) ?? dash },
                      { label: 'Supply type', value: e.supplyType === 'intra_state' ? 'Intra-state (CGST + SGST)' : 'Inter-state (IGST)' },
                      { label: 'Amounts are', value: e.taxInclusive ? 'Tax inclusive' : 'Tax exclusive' },
                    ]}
                  />
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Lines" description="Amounts and GST as calculated by CORREM BOOKS." />
                <CardBody className="space-y-5">
                  <div className="rounded-md border border-border">
                    <Table caption={`Lines of expense ${e.expenseNumber}`}>
                      <THead>
                        <TR>
                          <TH className="w-8">#</TH>
                          <TH>Category and description</TH>
                          <TH numeric>GST</TH>
                          <TH numeric>Taxable</TH>
                          <TH numeric>Tax</TH>
                          <TH numeric>Total</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {e.lines.map((l) => (
                          <TR key={l.lineNumber}>
                            <TD className="align-top text-muted-foreground tabular">{l.lineNumber}</TD>
                            <TD className="align-top">
                              <p className="font-medium text-foreground">{account(l.accountId)}</p>
                              {l.description && l.description !== accounts.data?.get(l.accountId)?.name && <p className="text-[13px] text-foreground-secondary">{l.description}</p>}
                              {l.hsnSac && <p className="text-xs text-muted-foreground">HSN/SAC <span className="font-mono">{l.hsnSac}</span></p>}
                              {e.taxInclusive && <p className="text-xs text-muted-foreground">Entered <Money value={l.amount} /> including GST</p>}
                            </TD>
                            <TD numeric className="align-top">{l.taxRatePercent !== null ? formatPercent(l.taxRatePercent) : <span className="text-muted-foreground">No GST</span>}</TD>
                            <TD numeric className="align-top"><Money value={l.taxableAmount} /></TD>
                            <TD numeric className="align-top"><Money value={sumAmounts([l.cgstAmount, l.sgstAmount, l.igstAmount])} /></TD>
                            <TD numeric className="align-top font-medium"><Money value={l.totalAmount} /></TD>
                          </TR>
                        ))}
                      </TBody>
                    </Table>
                  </div>
                  <DocumentTotals
                    totals={{ subTotal: e.subTotal, discountTotal: '0.00', taxableTotal: e.taxableTotal, cgstTotal: e.cgstTotal, sgstTotal: e.sgstTotal, igstTotal: e.igstTotal, roundOff: e.roundOff, total: e.total }}
                    extra={e.reimbursement ? [{ label: 'Reimbursed', value: e.total }] : undefined}
                  />
                </CardBody>
              </Card>
              {e.notes && (
                <Card>
                  <CardHeader title="Notes" />
                  <CardBody><p className="text-sm whitespace-pre-line text-foreground">{e.notes}</p></CardBody>
                </Card>
              )}
            </div>
            <div className="space-y-6">
              <StatTile label="Expense amount" value={<Money value={e.total} />} hint={dec(taxTotal).gt(0) ? <>includes GST of <Money value={taxTotal} /></> : 'No GST'} />
              <Card>
                <CardHeader title="Workflow" />
                <CardBody>
                  <ol className="space-y-3 text-sm">
                    <Step done label="Recorded as draft" />
                    <Step done={!!e.submittedAt} label="Submitted for approval" when={e.submittedAt} />
                    {e.rejectedAt && <Step done label="Rejected" when={e.rejectedAt} tone="danger" />}
                    <Step done={!!e.approvedAt} label="Approved and posted" when={e.approvedAt} />
                    {employeePaid && (
                      <Step
                        done={!!e.reimbursement}
                        label="Reimbursed"
                        when={e.reimbursement?.date}
                        dateOnly
                        detail={e.reimbursement ? <>From {account(e.reimbursement.paidFromAccountId)}{e.reimbursement.reference ? ` · Ref ${e.reimbursement.reference}` : ''}</> : undefined}
                      />
                    )}
                    {e.voidedAt && <Step done label="Voided" when={e.voidedAt} tone="danger" />}
                  </ol>
                  <p className="mt-4 text-xs text-muted-foreground">Who did each step is in the History tab.</p>
                </CardBody>
              </Card>
            </div>
          </div>
        </TabsContent>
        {can('accounting', 'view') && <TabsContent value="journal">{tab === 'journal' && <JournalEntries expense={e} />}</TabsContent>}
        <TabsContent value="files">{tab === 'files' && <AttachmentsPanel entityType="expense" entityId={e.id} resource="expenses" />}</TabsContent>
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType="expense" entityId={e.id} />}</TabsContent>
      </Tabs>

      <ConfirmDialog
        open={dialog === 'approve'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Approve ${e.expenseNumber}?`}
        description={
          <>
            <Money value={e.total} /> is posted to the ledger on {formatDate(e.expenseDate)}: the expense account{e.lines.length > 1 ? 's are' : ' is'} debited
            {employeePaid ? ' and Employee Reimbursements is credited until the employee is paid back.' : ' and the paid-through account is credited.'} Refused if the date is on or before the books lock date.
          </>
        }
        confirmLabel="Approve"
        tone="primary"
        pending={approve.isPending}
        onConfirm={() => { approve.mutate(e); }}
      />
      <ReasonDialog
        open={dialog === 'reject'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Reject ${e.expenseNumber}?`}
        description="The expense goes back to the person who recorded it, who can edit it and submit it again."
        confirmLabel="Reject"
        reasonLabel="Reason for rejecting"
        pending={reject.isPending}
        onConfirm={(reason) => { reject.mutate({ e, reason }); }}
      />
      {dialog === 'reimburse' && (
        <ReimburseDialog
          open
          onOpenChange={(o) => { if (!o) setDialog(null); }}
          expense={e}
          pending={reimburse.isPending}
          onReimburse={(body, key) => reimburse.mutateAsync({ body, key })}
        />
      )}
      <ReasonDialog
        open={dialog === 'voidReimbursement'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Void the reimbursement of ${e.expenseNumber}?`}
        description="Its posting is reversed and the amount is owed to the employee again. Use this for a bounced cheque or a payment recorded by mistake."
        confirmLabel="Void reimbursement"
        pending={voidReimbursement.isPending}
        onConfirm={(reason) => { voidReimbursement.mutate(reason); }}
      />
      <ReasonDialog
        open={dialog === 'void'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Void ${e.expenseNumber}?`}
        description="Its ledger posting is reversed on the expense date. A void expense cannot be edited or approved again; record a new one if needed."
        confirmLabel="Void expense"
        pending={voidExpense.isPending}
        onConfirm={(reason) => { voidExpense.mutate(reason); }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Delete ${e.expenseNumber}?`}
        description="This cannot be undone. Only draft and rejected expenses can be deleted; nothing has been posted to the ledger for it."
        confirmLabel="Delete"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
    </PageContainer>
  );
}

function Step({ done, label, when, detail, tone, dateOnly = false }: { done: boolean; label: string; when?: string | null | undefined; detail?: ReactNode; tone?: 'danger'; dateOnly?: boolean }) {
  return (
    <li className="flex gap-3">
      <span
        aria-hidden="true"
        className={`mt-1.5 size-2.5 shrink-0 rounded-full ${done ? (tone === 'danger' ? 'bg-danger' : 'bg-success') : 'border border-border-strong bg-surface'}`}
      />
      <div className="min-w-0">
        <p className={done ? 'font-medium text-foreground' : 'text-muted-foreground'}>
          {label}
          <span className="sr-only">{done ? ' (done)' : ' (not yet)'}</span>
        </p>
        {when && <p className="text-xs text-muted-foreground">{dateOnly ? formatDate(when) : formatDateTime(when)}</p>}
        {detail && <p className="text-xs text-muted-foreground">{detail}</p>}
      </div>
    </li>
  );
}

/** The ledger entries the expense and its reimbursement posted (reversals included), from GET /journals by source. */
function JournalEntries({ expense }: { expense: Expense }) {
  const q = useQuery({ queryKey: expenseKeys.journals(expense.id), queryFn: ({ signal }) => expenseJournals(expense.id, signal) });
  if (q.isPending) return <Card><CardBody className="space-y-3 pt-5"><Skeleton className="h-5 w-60" /><Skeleton className="h-24 w-full" /></CardBody></Card>;
  if (q.error) return <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>;
  if (q.data.length === 0) {
    return (
      <Card>
        <EmptyState
          title="Nothing posted yet"
          description={expense.status === 'approved' || expense.status === 'reimbursed' || expense.status === 'void' ? 'No ledger entries were found for this expense (an expense of zero moves no money).' : 'An expense reaches the ledger when it is approved.'}
        />
      </Card>
    );
  }
  return (
    <div className="space-y-4">
      {q.data.map((j) => (
        <Card key={j.id}>
          <CardHeader
            title={
              <span className="flex flex-wrap items-center gap-2">
                Entry {j.entryNumber}
                <Badge tone="neutral">{j.source.type === 'expense_reimbursement' ? 'Reimbursement' : 'Expense'}</Badge>
                {j.reversalOfId && <Badge tone="warning">Reversal</Badge>}
              </span>
            }
            description={`${formatDate(j.date)}${j.description ? ` · ${j.description}` : ''}`}
            action={
              <Button variant="link" size="sm" asChild>
                <Link to={`/accounting/journals/${j.id}`}>
                  Open journal <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            }
          />
          <CardBody>
            <div className="rounded-md border border-border">
              <Table caption={`Lines of journal entry ${j.entryNumber}`}>
                <THead>
                  <TR>
                    <TH>Account</TH>
                    <TH numeric>Debit</TH>
                    <TH numeric>Credit</TH>
                  </TR>
                </THead>
                <TBody>
                  {j.lines.map((l) => (
                    <TR key={l.lineNumber}>
                      <TD>
                        {l.account.code ? `${l.account.code} · ` : ''}
                        {l.account.name}
                        {l.description && <span className="block text-xs text-muted-foreground">{l.description}</span>}
                      </TD>
                      <TD numeric><LedgerAmount value={l.debit} /></TD>
                      <TD numeric><LedgerAmount value={l.credit} /></TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          </CardBody>
        </Card>
      ))}
    </div>
  );
}
