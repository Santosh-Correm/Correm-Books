import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { DocumentStatus } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { describeAction, describeEntity } from '@/components/common/audit-trail';
import { useOrganisationSettings } from '@/components/forms/entity-selects';
import { PageContainer } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import {
  BankingIcon, CustomersIcon, DocumentIcon, ExpensesIcon, ItemsIcon, NewDocumentIcon, PaymentIcon, PurchasesIcon, ReceivablesIcon, RefreshIcon,
  ReportsIcon, SalesIcon, TransferIcon, VendorsIcon, WarningIcon, BalanceIcon, CalendarIcon,
} from '@/constants/icons';
import { usePageTitle } from '@/hooks/use-page-title';
import { financialYear, formatDate, formatDateTime, formatRelative, greeting, todayIso } from '@/utils/dates';
import { dec, sumAmounts } from '@/utils/money';
import { ROLE_LABELS, type Resource } from '@/utils/permissions';
import { CashFlowBars, RevenueExpensesChart } from '../components/charts';
import { expensesOf, revenueOf, useDashboard } from '../hooks/use-dashboard';

function Section({ title, link, children, className }: { title: string; link?: { to: string; label: string }; children: ReactNode; className?: string }) {
  return (
    <Card className={className}>
      <CardHeader title={title} action={link && <Link to={link.to} className="text-sm font-medium text-accent hover:underline">{link.label}</Link>} />
      <CardBody>{children}</CardBody>
    </Card>
  );
}

const QUICK_ACTIONS: { label: string; to: string; icon: typeof SalesIcon; perm: [Resource, 'create' | 'view'] }[] = [
  { label: 'New invoice', to: '/sales/invoices/new', icon: NewDocumentIcon, perm: ['sales', 'create'] },
  { label: 'New estimate', to: '/sales/estimates/new', icon: DocumentIcon, perm: ['sales', 'create'] },
  { label: 'New customer', to: '/customers/new', icon: CustomersIcon, perm: ['customers', 'create'] },
  { label: 'New vendor', to: '/vendors/new', icon: VendorsIcon, perm: ['vendors', 'create'] },
  { label: 'New bill', to: '/purchases/bills/new', icon: PurchasesIcon, perm: ['purchases', 'create'] },
  { label: 'Record payment', to: '/sales/payments/new', icon: PaymentIcon, perm: ['sales', 'create'] },
  { label: 'Add expense', to: '/expenses/new', icon: ExpensesIcon, perm: ['expenses', 'create'] },
  { label: 'Add item', to: '/inventory/items/new', icon: ItemsIcon, perm: ['items', 'create'] },
  { label: 'Bank transfer', to: '/banking/transfers/new', icon: TransferIcon, perm: ['banking', 'create'] },
  { label: 'View reports', to: '/reports', icon: ReportsIcon, perm: ['reports', 'view'] },
];

function AgeingCard({ title, query, to }: { title: string; query: ReturnType<typeof useDashboard>['receivables']; to: string }) {
  const r = query.data;
  const total = dec(r?.totals.total);
  return (
    <Section title={title} link={{ to, label: 'View report' }}>
      {query.isPending && <Skeleton className="h-32 w-full" />}
      {query.error && <ErrorState error={query.error} onRetry={() => void query.refetch()} />}
      {r && total.isZero() && <EmptyState title="Nothing outstanding" className="py-6" />}
      {r && !total.isZero() && (
        <ul className="space-y-3">
          {r.buckets.map((b) => {
            const v = (r.totals.buckets as Record<string, string | undefined>)[b.key] ?? '0';
            const pct = total.isZero() ? 0 : dec(v).dividedBy(total).times(100).toNumber();
            return (
              <li key={b.key}>
                <div className="mb-1 flex justify-between text-sm">
                  <span className="text-foreground-secondary">{b.label}</span>
                  <Money value={v} />
                </div>
                <Progress value={pct} label={`${b.label}: ${String(Math.round(pct))}% of the total`} />
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

/** Dashboard in the HRMS layout: greeting header with inline figures and Refresh, then cards. */
/** Today in India time, the suite way: "Monday 21 Dec 2026". */
// Checklist 26: the date line uses the device clock: "Wednesday, December 16".
const DEVICE_DAY = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

export default function DashboardPage() {
  const { me, can } = useSession();
  usePageTitle('Dashboard');
  const org = useOrganisationSettings();
  const now = new Date();
  const today = todayIso(now);
  const fy = financialYear(now, org.data?.fiscalYearStartMonth ?? 4);
  const period = { from: fy.from, to: today };
  const d = useDashboard(period, today);
  const firstName = me.user.name.split(/\s+/)[0] ?? me.user.name;

  const overdue = (d.receivables.data?.documents ?? []).filter((x) => x.daysOverdue > 0).sort((a, b) => b.daysOverdue - a.daysOverdue);
  const upcomingBills = (d.payables.data?.documents ?? []).slice().sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 5);
  const cash = d.bank.data ? sumAmounts(d.bank.data.filter((a) => a.isActive && a.kind !== 'credit_card').map((a) => a.balance)) : undefined;
  const toCategorise = d.bank.data?.reduce((n, a) => n + a.uncategorizedLines, 0) ?? 0;
  const revenue = d.pl.data ? revenueOf(d.pl.data) : undefined;
  const expenses = d.pl.data ? expensesOf(d.pl.data) : undefined;
  const cf = d.cashFlow.data;

  const tile = (q: { isPending: boolean; error: unknown }, value: string | undefined) =>
    q.error ? <span className="text-base font-medium text-danger">Unavailable</span> : q.isPending || value === undefined ? <Skeleton className="h-7 w-28" /> : <Money value={value} />;

  return (
    <PageContainer>
      {/* Greeting header (HRMS pattern) */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-5">
        <div>
          <p className="text-sm text-muted-foreground">{DEVICE_DAY.format(now)}</p>
          <h1 tabIndex={-1} className="mt-1 text-2xl font-normal tracking-tight text-foreground outline-none sm:text-3xl lg:text-4xl">
            {greeting(now)},
            <br />
            {firstName}
          </h1>
          <p className="mt-2 text-sm text-foreground-secondary">
            {me.organisation.name} · {ROLE_LABELS[me.role] ?? me.role} · {fy.label}
          </p>
        </div>
        <div className="flex flex-col items-start gap-3 sm:items-end">
          <ul className="flex flex-wrap divide-x divide-border overflow-hidden rounded-md border border-border bg-surface text-sm text-foreground-secondary [&>li]:px-3 [&>li]:py-1.5 [&_svg]:text-muted-foreground">
            {d.enabled.reports && (
              <li className="flex items-center gap-2">
                <WarningIcon className="size-4" aria-hidden="true" />
                {d.receivables.data ? `${String(overdue.length)} overdue invoice${overdue.length === 1 ? '' : 's'}` : '…'}
              </li>
            )}
            {d.enabled.reports && (
              <li className="flex items-center gap-2">
                <CalendarIcon className="size-4" aria-hidden="true" />
                {d.payables.data ? `${String(d.payables.data.documents.length)} unpaid bill${d.payables.data.documents.length === 1 ? '' : 's'}` : '…'}
              </li>
            )}
            {d.enabled.banking && (
              <li className="flex items-center gap-2">
                <BankingIcon className="size-4" aria-hidden="true" />
                {d.bank.data ? `${String(toCategorise)} bank line${toCategorise === 1 ? '' : 's'} to categorise` : '…'}
              </li>
            )}
          </ul>
          <div className="flex items-center gap-3">
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {d.updatedAt > 0 ? `Updated ${formatDateTime(new Date(d.updatedAt).toISOString())}` : 'Loading…'}
            </span>
            <Button variant="secondary" size="sm" icon={<RefreshIcon />} loading={d.isFetching} onClick={() => void d.refetchAll()}>
              Refresh
            </Button>
          </div>
        </div>
      </div>

      {!d.enabled.reports && (
        <Card className="mb-6">
          <CardBody className="pt-5 text-sm text-foreground-secondary">Your role does not include financial reports, so summary figures are not shown. Use the navigation to open your work.</CardBody>
        </Card>
      )}

      {/* Summary tiles */}
      <h2 className="sr-only">Summary</h2>
      <div className="mb-5 grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-2.5 xl:grid-cols-3 2xl:grid-cols-6">
        {d.enabled.reports && <StatTile label="Receivables" icon={<ReceivablesIcon className="text-accent" aria-hidden="true" />} value={tile(d.receivables, d.receivables.data?.totals.total)} empty={dec(d.receivables.data?.totals.total).isZero()} to="/reports/receivables-ageing" hint="Unpaid customer invoices" />}
        {d.enabled.reports && <StatTile label="Payables" icon={<PurchasesIcon className="text-chart-2" aria-hidden="true" />} value={tile(d.payables, d.payables.data?.totals.total)} empty={dec(d.payables.data?.totals.total).isZero()} to="/reports/payables-ageing" hint="Unpaid vendor bills" />}
        {d.enabled.banking && <StatTile label="Cash and bank" icon={<BankingIcon className="text-success" aria-hidden="true" />} value={tile(d.bank, cash)} empty={dec(cash).isZero()} to="/banking" hint="Bank and cash accounts" />}
        {d.enabled.reports && <StatTile label="Revenue" icon={<SalesIcon className="text-accent" aria-hidden="true" />} value={tile(d.pl, revenue)} empty={dec(revenue).isZero()} to="/reports/profit-and-loss" hint={`${fy.label} to date`} />}
        {d.enabled.reports && <StatTile label="Expenses" icon={<ExpensesIcon className="text-chart-2" aria-hidden="true" />} value={tile(d.pl, expenses)} empty={dec(expenses).isZero()} to="/reports/profit-and-loss" hint={`${fy.label} to date`} />}
        {d.enabled.reports && <StatTile label="Net profit" icon={<BalanceIcon className="text-success" aria-hidden="true" />} value={tile(d.pl, d.pl.data?.netProfit)} empty={dec(d.pl.data?.netProfit).isZero()} to="/reports/profit-and-loss" hint={`${fy.label} to date`} />}
      </div>

      {d.enabled.reports && (
        <div className="mb-6 grid grid-cols-1 gap-6 xl:grid-cols-3">
          <Section title="Revenue vs expenses" link={{ to: '/reports/profit-and-loss', label: 'Profit and loss' }} className="xl:col-span-2">
            {d.trend.isPending && <Skeleton className="h-64 w-full" />}
            {d.trend.error ? (
              <ErrorState error={d.trend.error} />
            ) : d.trend.data && d.trend.data.every((m) => m.revenue === 0 && m.expenses === 0) ? (
              <EmptyState title="No revenue or expenses yet" description="Approved invoices, bills and expenses will appear here month by month." className="h-64" />
            ) : (
              d.trend.data && <RevenueExpensesChart data={d.trend.data} />
            )}
          </Section>
          <Section title="Cash flow" link={{ to: '/reports/cash-flow', label: 'Cash flow statement' }}>
            {d.cashFlow.isPending && <Skeleton className="h-40 w-full" />}
            {d.cashFlow.error && <ErrorState error={d.cashFlow.error} onRetry={() => void d.cashFlow.refetch()} />}
            {cf && (
              <>
                <CashFlowBars
                  rows={[
                    { label: 'Operating', value: cf.operating.total, amount: dec(cf.operating.total).toNumber() },
                    { label: 'Investing', value: cf.investing.total, amount: dec(cf.investing.total).toNumber() },
                    { label: 'Financing', value: cf.financing.total, amount: dec(cf.financing.total).toNumber() },
                    { label: 'Net change in cash', value: cf.netChangeInCash, amount: dec(cf.netChangeInCash).toNumber() },
                  ]}
                />
                <p className="mt-4 text-xs text-muted-foreground">
                  {formatDate(cf.from)} – {formatDate(cf.to)} · closing cash <Money value={cf.closingCash} />
                </p>
              </>
            )}
          </Section>
        </div>
      )}

      {d.enabled.reports && (
        <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <AgeingCard title="Receivables ageing" query={d.receivables} to="/reports/receivables-ageing" />
          <AgeingCard title="Payables ageing" query={d.payables} to="/reports/payables-ageing" />
        </div>
      )}

      <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        {d.enabled.reports && (
          <Section title="Overdue invoices" link={{ to: '/sales/invoices?overdue=true', label: 'View all' }}>
            {d.receivables.isPending && <Skeleton className="h-24 w-full" />}
            {d.receivables.data && overdue.length === 0 && <EmptyState title="No overdue invoices" className="py-6" />}
            <ul className="divide-y divide-border">
              {overdue.slice(0, 5).map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <Link to={`/sales/invoices/${x.id}`} className="font-medium text-accent hover:underline">{x.number}</Link>
                    <p className="truncate text-xs text-muted-foreground">{x.partyName} · {String(x.daysOverdue)} days overdue</p>
                  </div>
                  <Money value={x.balance} />
                </li>
              ))}
            </ul>
          </Section>
        )}
        {d.enabled.reports && (
          <Section title="Bills to pay" link={{ to: '/purchases/bills?status=open', label: 'View all' }}>
            {d.payables.isPending && <Skeleton className="h-24 w-full" />}
            {d.payables.data && upcomingBills.length === 0 && <EmptyState title="No unpaid bills" className="py-6" />}
            <ul className="divide-y divide-border">
              {upcomingBills.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <Link to={`/purchases/bills/${x.id}`} className="font-medium text-accent hover:underline">{x.number}</Link>
                    <p className="truncate text-xs text-muted-foreground">{x.partyName} · due {formatDate(x.dueDate)}{x.daysOverdue > 0 ? ` (${String(x.daysOverdue)} days late)` : ''}</p>
                  </div>
                  <Money value={x.balance} />
                </li>
              ))}
            </ul>
          </Section>
        )}
        {d.enabled.sales && (
          <Section title="Recent invoices" link={{ to: '/sales/invoices', label: 'All invoices' }}>
            {d.recentInvoices.isPending && <Skeleton className="h-24 w-full" />}
            {d.recentInvoices.error && <ErrorState error={d.recentInvoices.error} />}
            {d.recentInvoices.data?.items.length === 0 && <EmptyState title="No invoices yet" className="py-6" action={can('sales', 'create') && <Button asChild variant="secondary"><Link to="/sales/invoices/new">Create an invoice</Link></Button>} />}
            <ul className="divide-y divide-border">
              {d.recentInvoices.data?.items.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2.5">
                  <div className="min-w-0">
                    <Link to={`/sales/invoices/${i.id}`} className="font-medium text-accent hover:underline">{i.invoiceNumber}</Link>
                    <p className="truncate text-xs text-muted-foreground">{i.customer.displayName} · {formatDate(i.invoiceDate)}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <DocumentStatus status={i.status} overdue={i.overdue} />
                    <Money value={i.total} />
                  </div>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {d.enabled.audit && (
          <Section title="Recent activity" link={{ to: '/security/audit-log', label: 'Audit log' }}>
            {d.activity.isPending && <Skeleton className="h-24 w-full" />}
            {d.activity.data?.items.length === 0 && <EmptyState title="No activity yet" className="py-6" />}
            <ul className="divide-y divide-border">
              {d.activity.data?.items.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="min-w-0 truncate text-foreground">
                    <span className="font-medium">{a.actorName ?? a.actorType}</span> · {describeAction(a.action)}
                    {describeEntity(a.entityType) && <span className="text-muted-foreground"> ({describeEntity(a.entityType)})</span>}
                  </span>
                  <time dateTime={a.occurredAt} className="shrink-0 text-xs text-muted-foreground">{formatRelative(a.occurredAt)}</time>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>

      <Section title="Quick actions">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {QUICK_ACTIONS.filter((a) => can(a.perm[0], a.perm[1])).map((a) => (
            <li key={a.to}>
              <Link to={a.to} className="flex h-full items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-sm font-medium text-foreground transition-colors hover:border-accent hover:bg-surface-hover">
                <a.icon className="size-5 shrink-0 text-accent" aria-hidden="true" />
                {a.label}
              </Link>
            </li>
          ))}
        </ul>
      </Section>
    </PageContainer>
  );
}
