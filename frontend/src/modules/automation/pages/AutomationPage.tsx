import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { api, unwrapPage } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { EmptyState, ErrorState, NotAvailable } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ExpensesIcon, PurchasesIcon, SalesIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';

const PREVIEW = 5;

interface QueueRow {
  id: string;
  number: string;
  to: string;
  party: string;
  date: string;
  total: string;
}

function QueueCard({ title, description, allowed, deniedText, query, viewAllTo, viewAllLabel, emptyText, approveText }: {
  title: string;
  description: string;
  allowed: boolean;
  deniedText: string;
  query: { isPending: boolean; error: unknown; data: { rows: QueueRow[]; total: number } | undefined; refetch: () => unknown };
  viewAllTo: string;
  viewAllLabel: string;
  emptyText: string;
  approveText: ReactNode;
}) {
  return (
    <Card className="flex flex-col">
      <CardHeader
        title={title}
        description={description}
        action={allowed && query.data && query.data.total > 0 && <Link to={viewAllTo} className="text-sm font-medium whitespace-nowrap text-accent hover:underline">{viewAllLabel}</Link>}
      />
      <CardBody className="flex-1">
        {!allowed && <p className="text-sm text-muted-foreground">{deniedText}</p>}
        {allowed && query.isPending && <Skeleton className="h-28 w-full" />}
        {allowed && query.error !== null && query.error !== undefined && <ErrorState error={query.error} onRetry={() => void query.refetch()} />}
        {allowed && query.data?.total === 0 && <EmptyState title={emptyText} className="py-6" />}
        {allowed && query.data && query.data.rows.length > 0 && (
          <>
            <ul className="divide-y divide-border">
              {query.data.rows.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <Link to={r.to} className="font-medium text-accent hover:underline">{r.number}</Link>
                    <p className="truncate text-xs text-muted-foreground">{r.party} · {formatDate(r.date)}</p>
                  </div>
                  <Money value={r.total} />
                </li>
              ))}
            </ul>
            {query.data.total > query.data.rows.length && (
              <p className="mt-2 text-xs text-muted-foreground">
                Showing {query.data.rows.length} of {query.data.total}. <Link to={viewAllTo} className="text-accent underline underline-offset-2 hover:decoration-2">See all</Link>
              </p>
            )}
          </>
        )}
        {allowed && <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground">{approveText}</p>}
      </CardBody>
    </Card>
  );
}

/**
 * Approvals queue built from real lists (submitted expenses, draft invoices,
 * draft bills), each behind its own permission. Workflow rules, approval
 * policies and reminders have no backend and are shown as not available.
 */
export default function AutomationPage() {
  const { can } = useSession();
  const canExpenses = can('expenses', 'view');
  const canSales = can('sales', 'view');
  const canPurchases = can('purchases', 'view');

  const expenses = useQuery({
    queryKey: ['expenses', 'approval-queue', PREVIEW],
    queryFn: async ({ signal }) => {
      const p = await unwrapPage(api.GET('/api/v1/expenses', { params: { query: { status: 'submitted', pageSize: PREVIEW, sort: '-expenseDate' } }, signal }));
      return {
        total: p.meta.total,
        rows: p.items.map((e): QueueRow => ({ id: e.id, number: e.expenseNumber, to: `/expenses/${e.id}`, party: e.vendor?.displayName ?? e.employeeName ?? (e.paidBy === 'employee' ? 'Employee' : 'Company'), date: e.expenseDate, total: e.total })),
      };
    },
    enabled: canExpenses,
  });
  const invoices = useQuery({
    queryKey: ['invoices', 'approval-queue', PREVIEW],
    queryFn: async ({ signal }) => {
      const p = await unwrapPage(api.GET('/api/v1/invoices', { params: { query: { status: 'draft', pageSize: PREVIEW, sort: '-invoiceDate' } }, signal }));
      return { total: p.meta.total, rows: p.items.map((i): QueueRow => ({ id: i.id, number: i.invoiceNumber, to: `/sales/invoices/${i.id}`, party: i.customer.displayName, date: i.invoiceDate, total: i.total })) };
    },
    enabled: canSales,
  });
  const bills = useQuery({
    queryKey: ['bills', 'approval-queue', PREVIEW],
    queryFn: async ({ signal }) => {
      const p = await unwrapPage(api.GET('/api/v1/bills', { params: { query: { status: 'draft', pageSize: PREVIEW, sort: '-billDate' } }, signal }));
      return { total: p.meta.total, rows: p.items.map((b): QueueRow => ({ id: b.id, number: b.billNumber, to: `/purchases/bills/${b.id}`, party: b.vendor.displayName, date: b.billDate, total: b.total })) };
    },
    enabled: canPurchases,
  });

  const count = (allowed: boolean, q: { isPending: boolean; error: unknown; data: { total: number } | undefined }) =>
    !allowed ? <span className="text-base font-medium text-muted-foreground">No access</span> : q.error ? <span className="text-base font-medium text-danger">Unavailable</span> : q.data ? q.data.total : <Skeleton className="h-7 w-12" />;

  return (
    <PageContainer>
      <PageHeader title="Automation & Approvals" description="Documents waiting for someone to review and approve them. Approving posts them to the ledger." />

      <h2 className="sr-only">Waiting for approval</h2>
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatTile label="Expenses submitted" icon={<ExpensesIcon className="text-accent" aria-hidden="true" />} value={count(canExpenses, expenses)} empty={expenses.data?.total === 0} to={canExpenses ? '/expenses?status=submitted' : undefined} hint="Waiting for approval or rejection" />
        <StatTile label="Draft invoices" icon={<SalesIcon className="text-accent" aria-hidden="true" />} value={count(canSales, invoices)} empty={invoices.data?.total === 0} to={canSales ? '/sales/invoices?status=draft' : undefined} hint="Not yet approved or posted" />
        <StatTile label="Draft bills" icon={<PurchasesIcon className="text-accent" aria-hidden="true" />} value={count(canPurchases, bills)} empty={bills.data?.total === 0} to={canPurchases ? '/purchases/bills?status=draft' : undefined} hint="Not yet approved or posted" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <QueueCard
          title="Expenses awaiting approval"
          description="Submitted expenses, newest first."
          allowed={canExpenses}
          deniedText="Your role cannot view expenses."
          query={expenses}
          viewAllTo="/expenses?status=submitted"
          viewAllLabel="View all"
          emptyText="No expenses are waiting for approval"
          approveText={can('expenses', 'approve') ? 'You can approve or reject these from each expense.' : 'Approving or rejecting expenses needs the expenses approval permission, which your role does not have.'}
        />
        <QueueCard
          title="Draft invoices"
          description="Invoices saved as drafts, newest first."
          allowed={canSales}
          deniedText="Your role cannot view sales."
          query={invoices}
          viewAllTo="/sales/invoices?status=draft"
          viewAllLabel="View all"
          emptyText="No draft invoices"
          approveText={can('sales', 'approve') ? 'Open an invoice to review and approve it; approval posts it to the ledger.' : 'Approving invoices needs the sales approval permission, which your role does not have.'}
        />
        <QueueCard
          title="Draft bills"
          description="Bills saved as drafts, newest first."
          allowed={canPurchases}
          deniedText="Your role cannot view purchases."
          query={bills}
          viewAllTo="/purchases/bills?status=draft"
          viewAllLabel="View all"
          emptyText="No draft bills"
          approveText={can('purchases', 'approve') ? 'Open a bill to review and approve it; approval posts it to the ledger.' : 'Approving bills needs the purchases approval permission, which your role does not have.'}
        />
      </div>

      <Card className="mt-6">
        <CardHeader title="Workflow rules, approval policies and reminders" />
        <NotAvailable
          feature="Automation"
          reason={
            <>
              The backend has no API for approval policies (amount limits, approvers, multi-level approval), workflow rules (automatic field updates, email alerts,
              webhooks), payment reminders or recurring schedules. Approval today is the built-in review of each expense, invoice and bill above — nothing runs
              automatically.
            </>
          }
          className="py-8"
        />
      </Card>
    </PageContainer>
  );
}
