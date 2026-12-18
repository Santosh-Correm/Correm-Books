import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { BalanceIcon, EditIcon, LockIcon, MoreIcon, TransferIcon, UploadIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { dec } from '@/utils/money';
import { KIND_LABEL, useBankAccount } from '../api';
import { AccountFormDialog } from '../components/AccountFormDialog';
import { ImportStatementDialog } from '../components/ImportStatementDialog';
import { ReconciliationsTab } from '../components/ReconciliationsTab';
import { StatementLines } from '../components/StatementLines';
import { StatementsTab } from '../components/StatementsTab';

const TABS = ['review', 'transactions', 'statements', 'reconciliations'] as const;
type Tab = (typeof TABS)[number];

/** One bank, card or cash account: lines to review, all statement lines, imports and reconciliations. */
export default function AccountPage() {
  const { accountId = '' } = useParams();
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = TABS.includes(raw as Tab) ? (raw as Tab) : 'review';
  const q = useBankAccount(accountId);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState(false);

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const a = q.data;
  const d = a.details;
  const setTab = (t: string) => { setParams(t === 'review' ? {} : { tab: t }, { replace: true }); };
  const bankLine = d ? [d.bankName, d.accountNumberMasked, d.ifsc ? `IFSC ${d.ifsc}` : null, d.branch].filter(Boolean).join(' · ') : '';
  const canImport = can('banking', 'create') && a.isActive;
  const inactiveNote = (
    <EmptyState
      icon={<LockIcon />}
      title="The account is inactive"
      description="The backend does not open statement lines, imports or reconciliations of an inactive account. Make the account active again in the chart of accounts to continue."
      action={can('accounting', 'view') && (
        <Button variant="secondary" asChild>
          <Link to="/accounting/chart-of-accounts">Chart of accounts</Link>
        </Button>
      )}
    />
  );

  return (
    <PageContainer>
      <PageHeader
        title={a.name}
        documentTitle={`${a.name} · Banking`}
        breadcrumbs={[{ label: 'Banking', to: '/banking' }, { label: a.name }]}
        status={
          <>
            <Badge tone="accent">{KIND_LABEL[a.kind]}</Badge>
            {!a.isActive && <StatusBadge status="inactive" />}
          </>
        }
        description={bankLine || (a.kind === 'cash' ? 'Cash account' : 'No bank details added')}
        actions={
          <>
            {canImport && (
              <Button icon={<UploadIcon />} onClick={() => { setImporting(true); }}>
                Import statement
              </Button>
            )}
            {can('banking', 'create') && a.isActive && (
              <Button variant="outline" asChild icon={<TransferIcon />}>
                <Link to={`/banking/transfers/new?fromAccountId=${a.accountId}`}>Transfer</Link>
              </Button>
            )}
            {a.isActive && tab !== 'reconciliations' && (
              <Button variant="outline" icon={<BalanceIcon />} onClick={() => { setTab('reconciliations'); }}>
                Reconcile
              </Button>
            )}
            {can('banking', 'edit') && a.kind !== 'cash' && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More account actions">
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem onSelect={() => { setEditing(true); }}>
                    <EditIcon aria-hidden="true" /> Edit bank details
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatTile label={a.kind === 'credit_card' ? 'Amount owed (books)' : 'Balance in CORREM BOOKS'} value={<Money value={a.balance} signed />} empty={dec(a.balance).isZero()} hint="Ledger balance as of today" />
        <StatTile label="Lines to review" value={a.uncategorizedLines} empty={a.uncategorizedLines === 0} hint="Imported, not yet matched or categorised" />
        <StatTile
          label="Last reconciled"
          value={a.lastReconciled ? formatDate(a.lastReconciled.statementDate) : 'Never'}
          empty={!a.lastReconciled}
          hint={a.lastReconciled ? <>Statement balance <Money value={a.lastReconciled.balance} /></> : 'Reconcile against a bank statement'}
        />
      </div>

      {!a.isActive && <InlineAlert tone="warning" className="mb-6" title="Inactive account">New statement imports, reviews, transfers and reconciliations are not possible while the account is inactive.</InlineAlert>}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Account sections">
          <TabsTrigger value="review">
            To review
            {a.uncategorizedLines > 0 && <span className="rounded-full bg-accent-soft px-1.5 text-xs font-semibold text-accent">{a.uncategorizedLines}<span className="sr-only"> {a.uncategorizedLines === 1 ? 'line' : 'lines'}</span></span>}
          </TabsTrigger>
          <TabsTrigger value="transactions">Transactions</TabsTrigger>
          <TabsTrigger value="statements">Statements</TabsTrigger>
          <TabsTrigger value="reconciliations">Reconciliations</TabsTrigger>
        </TabsList>
        <TabsContent value="review">
          {tab === 'review' && (a.isActive ? <StatementLines account={a} mode="review" onImport={canImport ? () => { setImporting(true); } : undefined} /> : inactiveNote)}
        </TabsContent>
        <TabsContent value="transactions">
          {tab === 'transactions' && (a.isActive ? <StatementLines account={a} mode="all" onImport={canImport ? () => { setImporting(true); } : undefined} /> : inactiveNote)}
        </TabsContent>
        <TabsContent value="statements">
          {tab === 'statements' && (a.isActive ? <StatementsTab account={a} onImport={() => { setImporting(true); }} /> : inactiveNote)}
        </TabsContent>
        <TabsContent value="reconciliations">
          {tab === 'reconciliations' && (a.isActive ? <ReconciliationsTab account={a} /> : inactiveNote)}
        </TabsContent>
      </Tabs>

      {a.isActive && <ImportStatementDialog account={a} open={importing} onOpenChange={setImporting} onImported={() => { setTab('review'); }} />}
      <AccountFormDialog open={editing} onOpenChange={setEditing} account={a} />
    </PageContainer>
  );
}
