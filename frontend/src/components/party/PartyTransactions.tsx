import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api, unwrapPage } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { DocumentStatus } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AddIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import type { Resource } from '@/utils/permissions';
import type { PartyKind } from './types';

interface Row {
  id: string;
  date: string;
  number: string;
  status: string;
  overdue?: boolean;
  amount: string;
  balance?: string;
}

interface Section {
  key: string;
  title: string;
  resource: Resource;
  listPath: string;
  newPath?: string;
  balanceLabel?: string;
  load: (signal: AbortSignal) => Promise<{ rows: Row[]; total: number }>;
}

const PAGE = { page: 1, pageSize: 10 };

function sectionsFor(kind: PartyKind, id: string): Section[] {
  if (kind === 'customer') {
    return [
      { key: 'invoices', title: 'Invoices', resource: 'sales', listPath: `/sales/invoices?customerId=${id}`, newPath: `/sales/invoices/new?customerId=${id}`, balanceLabel: 'Balance due',
        load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/invoices', { params: { query: { ...PAGE, customerId: id, sort: '-invoiceDate' } }, signal })); return { total: p.meta.total, rows: p.items.map((i) => ({ id: i.id, date: i.invoiceDate, number: i.invoiceNumber, status: i.status, overdue: i.overdue, amount: i.total, balance: i.balanceDue })) }; } },
      { key: 'payments', title: 'Payments received', resource: 'sales', listPath: `/sales/payments?customerId=${id}`, newPath: `/sales/payments/new?customerId=${id}`, balanceLabel: 'Unused',
        load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/customer-payments', { params: { query: { ...PAGE, customerId: id } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.paymentDate, number: x.paymentNumber, status: x.status, amount: x.amount, balance: x.unusedAmount })) }; } },
      { key: 'estimates', title: 'Estimates', resource: 'sales', listPath: `/sales/estimates?customerId=${id}`, newPath: `/sales/estimates/new?customerId=${id}`,
        load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/estimates', { params: { query: { ...PAGE, customerId: id } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.estimateDate, number: x.estimateNumber, status: x.status, amount: x.total })) }; } },
      { key: 'orders', title: 'Sales orders', resource: 'sales', listPath: `/sales/orders?customerId=${id}`, newPath: `/sales/orders/new?customerId=${id}`,
        load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/sales-orders', { params: { query: { ...PAGE, customerId: id } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.orderDate, number: x.salesOrderNumber, status: x.status, amount: x.total })) }; } },
      { key: 'credit-notes', title: 'Credit notes', resource: 'sales', listPath: `/sales/credit-notes?customerId=${id}`, newPath: `/sales/credit-notes/new?customerId=${id}`, balanceLabel: 'Balance',
        load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/credit-notes', { params: { query: { ...PAGE, customerId: id } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.creditNoteDate, number: x.creditNoteNumber, status: x.status, amount: x.total, balance: x.balance })) }; } },
      { key: 'expenses', title: 'Billable expenses', resource: 'expenses', listPath: `/expenses?customerId=${id}`,
        load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/expenses', { params: { query: { ...PAGE, customerId: id } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.expenseDate, number: x.expenseNumber, status: x.status, amount: x.total })) }; } },
    ];
  }
  return [
    { key: 'bills', title: 'Bills', resource: 'purchases', listPath: `/purchases/bills?vendorId=${id}`, newPath: `/purchases/bills/new?vendorId=${id}`, balanceLabel: 'Balance due',
      load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/bills', { params: { query: { ...PAGE, vendorId: id, sort: '-billDate' } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.billDate, number: x.billNumber, status: x.status, overdue: x.overdue, amount: x.total, balance: x.balanceDue })) }; } },
    { key: 'payments', title: 'Payments made', resource: 'purchases', listPath: `/purchases/payments?vendorId=${id}`, newPath: `/purchases/payments/new?vendorId=${id}`, balanceLabel: 'Unused',
      load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/vendor-payments', { params: { query: { ...PAGE, vendorId: id } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.paymentDate, number: x.paymentNumber, status: x.status, amount: x.amount, balance: x.unusedAmount })) }; } },
    { key: 'orders', title: 'Purchase orders', resource: 'purchases', listPath: `/purchases/orders?vendorId=${id}`, newPath: `/purchases/orders/new?vendorId=${id}`,
      load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/purchase-orders', { params: { query: { ...PAGE, vendorId: id } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.orderDate, number: x.purchaseOrderNumber, status: x.status, amount: x.total })) }; } },
    { key: 'vendor-credits', title: 'Vendor credits', resource: 'purchases', listPath: `/purchases/vendor-credits?vendorId=${id}`, newPath: `/purchases/vendor-credits/new?vendorId=${id}`, balanceLabel: 'Balance',
      load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/vendor-credits', { params: { query: { ...PAGE, vendorId: id } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.vendorCreditDate, number: x.vendorCreditNumber, status: x.status, amount: x.total, balance: x.balance })) }; } },
    { key: 'expenses', title: 'Expenses', resource: 'expenses', listPath: `/expenses?vendorId=${id}`, newPath: `/expenses/new?vendorId=${id}`,
      load: async (signal) => { const p = await unwrapPage(api.GET('/api/v1/expenses', { params: { query: { ...PAGE, vendorId: id } }, signal })); return { total: p.meta.total, rows: p.items.map((x) => ({ id: x.id, date: x.expenseDate, number: x.expenseNumber, status: x.status, amount: x.total })) }; } },
  ];
}

const ROUTES: Record<string, string> = {
  invoices: '/sales/invoices', payments: '', estimates: '/sales/estimates', orders: '', 'credit-notes': '/sales/credit-notes', expenses: '/expenses',
  bills: '/purchases/bills', 'vendor-credits': '/purchases/vendor-credits',
};

function detailPath(kind: PartyKind, key: string, id: string) {
  if (key === 'payments') return kind === 'customer' ? `/sales/payments/${id}` : `/purchases/payments/${id}`;
  if (key === 'orders') return kind === 'customer' ? `/sales/orders/${id}` : `/purchases/orders/${id}`;
  return `${ROUTES[key] ?? ''}/${id}`;
}

function SectionCard({ kind, s }: { kind: PartyKind; s: Section }) {
  const { can } = useSession();
  const q = useQuery({ queryKey: ['party-transactions', kind, s.key, s.listPath], queryFn: ({ signal }) => s.load(signal) });
  return (
    <Card>
      <CardHeader
        title={s.title}
        description={q.data ? `${String(q.data.total)} in total` : undefined}
        action={
          <div className="flex items-center gap-2">
            {s.newPath && can(s.resource, 'create') && (
              <Button asChild variant="ghost" size="sm" icon={<AddIcon />}>
                <Link to={s.newPath}>New<span className="sr-only"> {s.title.toLowerCase()}</span></Link>
              </Button>
            )}
            {q.data && q.data.total > 0 && <Link to={s.listPath} className="text-sm font-medium text-accent hover:underline">View all<span className="sr-only"> {s.title.toLowerCase()}</span></Link>}
          </div>
        }
      />
      <CardBody className="px-0 pb-0">
        {q.isPending && <div className="px-5 pb-5"><Skeleton className="h-16 w-full" /></div>}
        {q.error && <div className="px-5 pb-5"><ErrorState error={q.error} onRetry={() => void q.refetch()} /></div>}
        {q.data?.rows.length === 0 && <EmptyState title={`No ${s.title.toLowerCase()}`} className="py-6" />}
        {q.data && q.data.rows.length > 0 && (
          <Table caption={s.title}>
            <THead>
              <TR>
                <TH>Date</TH>
                <TH>Number</TH>
                <TH>Status</TH>
                <TH numeric>Amount</TH>
                {s.balanceLabel && <TH numeric>{s.balanceLabel}</TH>}
              </TR>
            </THead>
            <TBody>
              {q.data.rows.map((r) => (
                <TR key={r.id}>
                  <TD>{formatDate(r.date)}</TD>
                  <TD><Link to={detailPath(kind, s.key, r.id)} className="font-medium text-accent hover:underline">{r.number}</Link></TD>
                  <TD><DocumentStatus status={r.status} overdue={r.overdue} /></TD>
                  <TD numeric><Money value={r.amount} /></TD>
                  {s.balanceLabel && <TD numeric><Money value={r.balance} /></TD>}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </CardBody>
    </Card>
  );
}

/** Every document of a customer or vendor, grouped by type (only the types the role may see). */
export function PartyTransactions({ kind, id }: { kind: PartyKind; id: string }) {
  const { can } = useSession();
  const sections = sectionsFor(kind, id).filter((s) => can(s.resource, 'view'));
  if (sections.length === 0) return <EmptyState title="Your role cannot view transactions" />;
  return (
    <div className="space-y-6">
      {sections.map((s) => <SectionCard key={s.key} kind={kind} s={s} />)}
    </div>
  );
}
