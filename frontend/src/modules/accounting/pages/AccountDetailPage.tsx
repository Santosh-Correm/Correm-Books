import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { AuditTrail } from '@/components/common/audit-trail';
import { Pagination } from '@/components/data-display/data-table';
import { DescriptionList } from '@/components/data-display/description-list';
import { LedgerAmount, Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { BalanceIcon, DeleteIcon, EditIcon, LockIcon, MoreIcon, ReportsIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { dec } from '@/utils/money';
import { accountingApi, accountName, keys, normalSide, subtypeLabel, typeLabel, type Account } from '../api';
import { AccountDeleteDialog, AccountStatusDialog } from '../components/account-actions';
import { AccountFormDialog } from '../components/AccountFormDialog';
import { LedgerTable, SourceCell } from '../components/LedgerTable';
import { PeriodInputs, useFinancialYear } from '../components/period';

/** One account: details, balance and its transactions (general ledger, or journal lines for roles without reports). */
export default function AccountDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: keys.account(id), queryFn: ({ signal }) => accountingApi.getAccount(id, signal) });
  const all = useQuery({ queryKey: keys.allAccounts, queryFn: ({ signal }) => accountingApi.listAccounts({}, signal) });
  const [dialog, setDialog] = useState<'edit' | 'status' | 'delete' | null>(null);

  if (q.isPending) return <PageLoader />;
  if (q.error) {
    return (
      <PageContainer>
        <PageHeader title="Account" breadcrumbs={[{ label: 'Accounting' }, { label: 'Chart of accounts', to: '/accounting/chart-of-accounts' }, { label: 'Account' }]} />
        <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
      </PageContainer>
    );
  }
  const a = q.data;
  const parent = a.parentId ? all.data?.find((x) => x.id === a.parentId) : undefined;
  const children = (all.data ?? []).filter((x) => x.parentId === a.id);
  const canEdit = can('accounting', 'edit');
  const canDelete = can('accounting', 'delete') && !a.systemKey;
  const side = normalSide(a.type);

  return (
    <PageContainer>
      <PageHeader
        title={a.name}
        documentTitle={`${a.name} · Chart of accounts`}
        breadcrumbs={[{ label: 'Accounting' }, { label: 'Chart of accounts', to: '/accounting/chart-of-accounts' }, { label: a.name }]}
        status={
          <>
            <StatusBadge status={a.isActive ? 'active' : 'inactive'} />
            {a.systemKey && (
              <Badge tone="neutral">
                <LockIcon aria-hidden="true" /> System account
              </Badge>
            )}
          </>
        }
        description={[a.code, `${typeLabel(a.type)} · ${subtypeLabel(a.subtype)}`].filter(Boolean).join(' · ')}
        actions={
          <>
            {can('reports', 'view') && (
              <Button variant="outline" asChild icon={<ReportsIcon />}>
                <Link to={`/accounting/general-ledger?accountId=${a.id}`}>General ledger</Link>
              </Button>
            )}
            {canEdit && (
              <Button variant="outline" icon={<EditIcon />} onClick={() => { setDialog('edit'); }}>
                Edit
              </Button>
            )}
            {((canEdit && !a.systemKey) || canDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>{a.name}</DropdownMenuLabel>
                  {canEdit && !a.systemKey && <DropdownMenuItem onSelect={() => { setDialog('status'); }}>{a.isActive ? 'Mark as inactive' : 'Mark as active'}</DropdownMenuItem>}
                  {canDelete && (
                    <>
                      <DropdownMenuSeparator />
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

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          {can('reports', 'view') ? <AccountLedger account={a} /> : <AccountJournalLines account={a} />}
        </div>
        <div className="space-y-6">
          <StatTile
            label="Balance as of today"
            icon={<BalanceIcon />}
            value={<Money value={a.balance ?? null} signed />}
            empty={dec(a.balance).isZero()}
            hint={`On the ${side === 'Dr' ? 'debit' : 'credit'} side, the normal side for ${typeLabel(a.type).toLowerCase()} accounts. A negative figure means the balance is on the other side.`}
          />
          <Card>
            <CardHeader title="Details" />
            <CardBody>
              <DescriptionList
                columns={1}
                items={[
                  { label: 'Account code', value: a.code ? <span className="font-mono">{a.code}</span> : null },
                  { label: 'Account type', value: `${typeLabel(a.type)} · ${subtypeLabel(a.subtype)}` },
                  { label: 'Parent account', value: parent ? <Link to={`/accounting/chart-of-accounts/${parent.id}`} className="text-accent hover:underline">{accountName(parent)}</Link> : a.parentId ? '…' : 'None (top level)' },
                  ...(children.length > 0
                    ? [{ label: 'Sub-accounts', value: (
                        <ul className="space-y-0.5">
                          {children.map((c) => <li key={c.id}><Link to={`/accounting/chart-of-accounts/${c.id}`} className="text-accent hover:underline">{accountName(c)}</Link></li>)}
                        </ul>
                      ) }]
                    : []),
                  { label: 'Currency', value: a.currency },
                  { label: 'Description', value: a.description ? <span className="whitespace-pre-line">{a.description}</span> : null },
                  ...(a.systemKey ? [{ label: 'System account', value: 'Posted to automatically by CORREM BOOKS. It cannot be deactivated, deleted or retyped.' }] : []),
                ]}
              />
            </CardBody>
          </Card>
          <AuditTrail entityType="account" entityId={a.id} />
        </div>
      </div>

      <AccountFormDialog open={dialog === 'edit'} onOpenChange={(o) => { if (!o) setDialog(null); }} account={a} />
      <AccountStatusDialog account={dialog === 'status' ? a : null} onClose={() => { setDialog(null); }} />
      <AccountDeleteDialog account={dialog === 'delete' ? a : null} onClose={() => { setDialog(null); }} onDeleted={() => void navigate('/accounting/chart-of-accounts')} />
    </PageContainer>
  );
}

/** The account's postings with running balance (reports:view). */
function AccountLedger({ account }: { account: Account }) {
  const { fy, today } = useFinancialYear();
  const [period, setPeriod] = useState<{ from: string; to: string } | null>(null);
  const from = period?.from ?? fy.from;
  const to = period?.to ?? today;
  const [page, setPage] = useState({ page: 1, pageSize: 25 });
  const valid = !!from && !!to && from <= to;
  const query = { accountId: account.id, from, to, page: page.page, pageSize: page.pageSize };
  const gl = useQuery({ queryKey: keys.generalLedger(query), queryFn: ({ signal }) => accountingApi.generalLedger(query, signal), enabled: valid, placeholderData: keepPreviousData });
  return (
    <Card>
      <CardHeader
        title="Transactions"
        description="From the general ledger, with the running balance."
        action={<Link to={`/accounting/general-ledger?accountId=${account.id}&from=${from}&to=${to}`} className="text-sm font-medium text-accent hover:underline">Open in general ledger</Link>}
      />
      <CardBody className="space-y-4 px-0 pb-0">
        <PeriodInputs className="px-5" from={from} to={to} onChange={(p) => { setPeriod(p); setPage((s) => ({ ...s, page: 1 })); }} />
        {gl.isPending && valid && <div className="px-5 pb-5"><Skeleton className="h-40 w-full" /></div>}
        {gl.error && <ErrorState error={gl.error} onRetry={() => void gl.refetch()} />}
        {gl.data && (
          <div aria-busy={gl.isFetching || undefined}>
            {gl.isPlaceholderData && <p role="status" className="px-5 pb-2 text-xs text-muted-foreground">Updating…</p>}
            <LedgerTable
              report={gl.data.report}
              meta={gl.data.meta}
              onPageChange={(p) => { setPage((s) => ({ ...s, page: p })); }}
              onPageSizeChange={(s) => { setPage({ page: 1, pageSize: s }); }}
            />
          </div>
        )}
      </CardBody>
    </Card>
  );
}

/** Without the reports permission: journal entries that touch the account, with this account's amounts. */
function AccountJournalLines({ account }: { account: Account }) {
  const [page, setPage] = useState({ page: 1, pageSize: 25 });
  const query = { accountId: account.id, page: page.page, pageSize: page.pageSize };
  const q = useQuery({ queryKey: keys.journalList(query), queryFn: ({ signal }) => accountingApi.listJournals(query, signal), placeholderData: keepPreviousData });
  return (
    <Card>
      <CardHeader
        title="Transactions"
        description="Journal entries that post to this account. Running balances are in the general ledger report, which your role cannot open."
        action={<Link to={`/accounting/journals?accountId=${account.id}`} className="text-sm font-medium text-accent hover:underline">View in journals</Link>}
      />
      <CardBody className="px-0 pb-0">
        {q.isPending && <div className="px-5 pb-5"><Skeleton className="h-40 w-full" /></div>}
        {q.error && <ErrorState error={q.error} onRetry={() => void q.refetch()} />}
        {q.data?.items.length === 0 && <EmptyState title="No transactions on this account" className="py-8" />}
        {q.data && q.data.items.length > 0 && (
          <>
            <Table caption={`Journal entries posting to ${account.name}`}>
              <THead>
                <TR>
                  <TH>Date</TH>
                  <TH>Journal</TH>
                  <TH>Transaction</TH>
                  <TH numeric>Debit</TH>
                  <TH numeric>Credit</TH>
                </TR>
              </THead>
              <TBody>
                {q.data.items.flatMap((j) =>
                  j.lines.filter((l) => l.account.id === account.id).map((l) => (
                    <TR key={`${j.id}-${String(l.lineNumber)}`}>
                      <TD className="whitespace-nowrap">{formatDate(j.date)}</TD>
                      <TD><Link to={`/accounting/journals/${j.id}`} className="font-medium text-accent hover:underline">#{j.entryNumber}</Link></TD>
                      <TD><SourceCell source={j.source} journalId={j.id} /></TD>
                      <TD numeric><LedgerAmount value={l.debit} /></TD>
                      <TD numeric><LedgerAmount value={l.credit} /></TD>
                    </TR>
                  )),
                )}
              </TBody>
            </Table>
            <Pagination meta={q.data.meta} onPageChange={(p) => { setPage((s) => ({ ...s, page: p })); }} onPageSizeChange={(s) => { setPage({ page: 1, pageSize: s }); }} />
          </>
        )}
      </CardBody>
    </Card>
  );
}
