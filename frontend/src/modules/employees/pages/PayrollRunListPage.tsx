import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DataTable, DateRangeFilter, TableFilter, TableSearch } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { AddIcon, EmployeesIcon, PaymentIcon, ReportsIcon, SettingsIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { PAYROLL_STATUSES, payrollApi, payrollKeys, type PayrollListQuery, type PayrollRunSummary } from '../api';
import { ManualPayrollNotice } from '../components/shared';

const col = createColumnHelper<PayrollRunSummary>();
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_VALUES = new Set<string>(PAYROLL_STATUSES.map((s) => s.value));

/** Payroll runs: server-side search, status and pay-date filters, sort and paging, with the totals of every matching run. */
export default function PayrollRunListPage() {
  const { can } = useSession();
  const lp = useListParams(['status', 'from', 'to'], { sort: '-payDate' });
  const f = lp.filters;
  const query: PayrollListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    sort: lp.sort as PayrollListQuery['sort'],
    ...(lp.search ? { search: lp.search } : {}),
    ...(f.status && STATUS_VALUES.has(f.status) ? { status: f.status as NonNullable<PayrollListQuery['status']> } : {}),
    ...(f.from && DATE.test(f.from) ? { from: f.from } : {}),
    ...(f.to && DATE.test(f.to) ? { to: f.to } : {}),
  };
  const list = useQuery({ queryKey: payrollKeys.list(query), queryFn: ({ signal }) => payrollApi.list(query, signal), placeholderData: keepPreviousData });

  const columns = useMemo(
    () => [
      col.accessor('payrollNumber', {
        header: 'Payroll#',
        meta: { sortKey: 'payrollNumber', hideable: false },
        cell: (c) => (
          <Link to={`/employees/payroll/${c.row.original.id}`} className="font-medium text-accent hover:underline">
            {c.getValue()}
          </Link>
        ),
      }),
      col.accessor('periodStart', {
        header: 'Pay period',
        meta: { sortKey: 'periodStart' },
        cell: (c) => <span className="whitespace-nowrap">{formatDate(c.getValue())} – {formatDate(c.row.original.periodEnd)}</span>,
      }),
      col.accessor('payDate', { header: 'Pay date', meta: { sortKey: 'payDate' }, cell: (c) => <span className="whitespace-nowrap">{formatDate(c.getValue())}</span> }),
      col.accessor('employeeCount', { header: 'Employees', meta: { numeric: true }, cell: (c) => <span className="tabular">{c.getValue()}</span> }),
      col.accessor('grossTotal', { header: 'Gross', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
      col.accessor('deductionsTotal', { header: 'Deductions', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
      col.accessor('netTotal', { header: 'Net pay', meta: { numeric: true, sortKey: 'netTotal' }, cell: (c) => <span className="font-medium"><Money value={c.getValue()} /></span> }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
    ],
    [],
  );

  const filtered = lp.activeFilterCount > 0;
  const totals = list.data?.meta.totals;
  const newButton = can('payroll', 'create') && (
    <Button asChild icon={<AddIcon />}>
      <Link to="/employees/payroll/new">New payroll run</Link>
    </Button>
  );
  return (
    <PageContainer>
      <PageHeader
        title="Payroll"
        description="Payroll runs: the pay you enter for each employee, with any PF, ESI, professional tax and TDS from your payroll settings, posted to the ledger when approved."
        actions={
          <>
            {can('employees', 'view') && (
              <Button variant="secondary" asChild icon={<EmployeesIcon />}>
                <Link to="/employees">Employees</Link>
              </Button>
            )}
            <Button variant="outline" asChild icon={<ReportsIcon />}>
              <Link to="/employees/payroll/statutory-summary">Statutory summary</Link>
            </Button>
            <Button variant="outline" asChild icon={<SettingsIcon />}>
              <Link to="/employees/payroll/settings">Payroll settings</Link>
            </Button>
            {newButton}
          </>
        }
      />
      <ManualPayrollNotice className="mb-4" />
      {totals && (list.data?.meta.total ?? 0) > 0 && (
        <section aria-label="Totals of the matching runs (void runs excluded)" className="mb-4 grid gap-4 sm:grid-cols-3">
          <StatTile label="Gross pay" value={<Money value={totals.gross} />} hint={filtered ? 'Matching runs, void excluded' : 'All runs, void excluded'} />
          <StatTile label="Deductions" value={<Money value={totals.deductions} />} />
          <StatTile label="Net pay" value={<Money value={totals.net} />} />
        </section>
      )}
      <DataTable
        id="payroll-runs"
        caption="Payroll runs list"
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
            <TableSearch label="Search payroll runs" placeholder="Payroll number" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter label="Status" value={f.status} onChange={(v) => { lp.update({ status: v }); }} options={PAYROLL_STATUSES} />
            <DateRangeFilter from={f.from} to={f.to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />
            {filtered && (
              <Button variant="ghost" size="sm" onClick={lp.reset}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No payroll runs match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={<PaymentIcon />} title="No payroll runs yet" description="Create a run for a pay period, enter each employee's pay, then approve it to post it to the ledger." action={newButton} />
          )
        }
      />
    </PageContainer>
  );
}
