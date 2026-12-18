import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DataTable, DateRangeFilter, TableFilter, TableSearch } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AddIcon, CloseIcon, ExpensesIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { EXPENSE_STATUSES, expenseApi, expenseKeys, PAID_BY, useCustomer, useVendor, type ExpenseListQuery, type ExpenseSummary } from '../api';

const col = createColumnHelper<ExpenseSummary>();
const dash = <span className="text-muted-foreground">—</span>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_VALUES: ReadonlySet<string> = new Set(EXPENSE_STATUSES.map((s) => s.value));

/** All expenses: server-side search, filters (also vendor/customer from their pages), sort and paging, kept in the URL. */
export default function ExpenseListPage() {
  const { can } = useSession();
  const lp = useListParams(['status', 'paidBy', 'billable', 'from', 'to', 'vendorId', 'customerId'], { sort: '-expenseDate' });
  const f = lp.filters;
  const vendorId = f.vendorId && UUID.test(f.vendorId) ? f.vendorId : undefined;
  const customerId = f.customerId && UUID.test(f.customerId) ? f.customerId : undefined;
  const query: ExpenseListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    sort: lp.sort as ExpenseListQuery['sort'],
    ...(lp.search ? { search: lp.search } : {}),
    ...(f.status && STATUS_VALUES.has(f.status) ? { status: f.status as NonNullable<ExpenseListQuery['status']> } : {}),
    ...(f.paidBy === 'company' || f.paidBy === 'employee' ? { paidBy: f.paidBy } : {}),
    ...(f.billable === 'true' || f.billable === 'false' ? { billable: f.billable } : {}),
    ...(f.from && DATE.test(f.from) ? { from: f.from } : {}),
    ...(f.to && DATE.test(f.to) ? { to: f.to } : {}),
    ...(vendorId ? { vendorId } : {}),
    ...(customerId ? { customerId } : {}),
  };
  const list = useQuery({ queryKey: expenseKeys.list(query), queryFn: ({ signal }) => expenseApi.list(query, signal), placeholderData: keepPreviousData });
  // Names for the vendor / customer filter chips (from the rows, else the record).
  const vendor = useVendor(vendorId);
  const customer = useCustomer(customerId);
  const vendorName = list.data?.items.find((x) => x.vendor?.id === vendorId)?.vendor?.displayName ?? vendor.data?.displayName ?? 'Selected vendor';
  const customerName = list.data?.items.find((x) => x.customer?.id === customerId)?.customer?.displayName ?? customer.data?.displayName ?? 'Selected customer';

  const columns = useMemo(
    () => [
      col.accessor('expenseDate', { header: 'Date', meta: { sortKey: 'expenseDate', hideable: false }, cell: (c) => <span className="whitespace-nowrap">{formatDate(c.getValue())}</span> }),
      col.accessor('expenseNumber', {
        header: 'Expense#',
        meta: { sortKey: 'expenseNumber' },
        cell: (c) => (
          <Link to={`/expenses/${c.row.original.id}`} className="font-medium text-accent hover:underline">
            {c.getValue()}
          </Link>
        ),
      }),
      col.accessor('paidBy', {
        header: 'Paid by',
        cell: (c) => (c.getValue() === 'employee' ? <span>Employee<span className="block text-xs text-muted-foreground">{c.row.original.employeeName}</span></span> : 'Company'),
      }),
      col.accessor((r) => r.vendor?.displayName ?? '', { id: 'vendor', header: 'Vendor', cell: (c) => c.getValue() || dash }),
      col.accessor((r) => r.customer?.displayName ?? '', {
        id: 'customer',
        header: 'Customer',
        cell: (c) =>
          c.getValue() ? (
            <span className="flex flex-wrap items-center gap-1.5">
              {c.getValue()}
              {c.row.original.billable && <Badge tone="accent">Billable</Badge>}
            </span>
          ) : (
            dash
          ),
      }),
      col.accessor('reference', { header: 'Reference', cell: (c) => c.getValue() ?? dash }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
      col.accessor('total', { header: 'Amount', meta: { numeric: true, sortKey: 'total' }, cell: (c) => <Money value={c.getValue()} /> }),
    ],
    [],
  );

  const filtered = lp.activeFilterCount > 0;
  const newPath = `/expenses/new${vendorId ? `?vendorId=${vendorId}` : customerId ? `?customerId=${customerId}` : ''}`;
  const newButton = can('expenses', 'create') && (
    <Button asChild icon={<AddIcon />}>
      <Link to={newPath}>Record expense</Link>
    </Button>
  );
  return (
    <PageContainer>
      <PageHeader title="Expenses" description="Money spent by the company or by employees, with approval before it reaches the ledger." actions={newButton} />
      <DataTable
        id="expenses"
        caption="Expenses list"
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        sort={lp.sort}
        onSortChange={(sort) => { lp.update({ sort }); }}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        rowClassName={(r) => (r.status === 'void' ? 'text-muted-foreground' : undefined)}
        toolbar={
          <>
            <TableSearch label="Search expenses" placeholder="Expense number, reference or employee" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter label="Status" value={f.status} onChange={(v) => { lp.update({ status: v }); }} options={EXPENSE_STATUSES} />
            <TableFilter label="Paid by" value={f.paidBy} onChange={(v) => { lp.update({ paidBy: v }); }} options={PAID_BY} />
            <TableFilter label="Billable" value={f.billable} onChange={(v) => { lp.update({ billable: v }); }} options={[{ value: 'true', label: 'Billable' }, { value: 'false', label: 'Not billable' }]} />
            <DateRangeFilter from={f.from} to={f.to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />
            {vendorId && <FilterChip label={`Vendor: ${vendorName}`} onRemove={() => { lp.update({ vendorId: undefined }); }} />}
            {customerId && <FilterChip label={`Customer: ${customerName}`} onRemove={() => { lp.update({ customerId: undefined }); }} />}
            {filtered && (
              <Button variant="ghost" size="sm" onClick={lp.reset}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No expenses match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={<ExpensesIcon />} title="No expenses yet" description="Record what the business spends, or what employees paid and are to be reimbursed." action={newButton} />
          )
        }
      />
    </PageContainer>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-surface-muted pr-1 pl-3 text-[13px] text-foreground">
      {label}
      <button type="button" onClick={onRemove} aria-label={`Remove filter ${label}`} className="rounded-full p-1 text-muted-foreground hover:bg-surface-hover hover:text-foreground">
        <CloseIcon className="size-3.5" aria-hidden="true" />
      </button>
    </span>
  );
}
