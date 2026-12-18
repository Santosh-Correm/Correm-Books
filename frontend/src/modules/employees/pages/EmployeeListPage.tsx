import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DataTable, TableFilter, TableSearch } from '@/components/data-display/data-table';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AddIcon, DownloadIcon, EmployeesIcon, MoreIcon, PaymentIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { EMPLOYEE_EXPORT_URL, EMPLOYEE_STATUSES, employeeApi, employeeKeys, type EmployeeListQuery, type EmployeeSummary } from '../api';

const col = createColumnHelper<EmployeeSummary>();
const dash = <span className="text-muted-foreground">—</span>;

/** The employee directory: server-side search, status and department filters, sort and paging, kept in the URL. */
export default function EmployeeListPage() {
  const { can } = useSession();
  const lp = useListParams(['status', 'department'], { sort: 'employeeNumber' });
  const f = lp.filters;
  const query: EmployeeListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    sort: lp.sort as EmployeeListQuery['sort'],
    ...(lp.search ? { search: lp.search } : {}),
    ...(f.status === 'active' || f.status === 'inactive' ? { status: f.status } : {}),
    ...(f.department ? { department: f.department } : {}),
  };
  const list = useQuery({ queryKey: employeeKeys.list(query), queryFn: ({ signal }) => employeeApi.list(query, signal), placeholderData: keepPreviousData });
  const departments = useQuery({ queryKey: employeeKeys.departments, queryFn: ({ signal }) => employeeApi.departments(signal), staleTime: 60_000 });

  const columns = useMemo(
    () => [
      col.accessor('employeeNumber', {
        header: 'Employee#',
        meta: { sortKey: 'employeeNumber', hideable: false },
        cell: (c) => (
          <Link to={`/employees/${c.row.original.id}`} className="font-medium text-accent hover:underline">
            {c.getValue()}
          </Link>
        ),
      }),
      col.accessor('displayName', {
        header: 'Name',
        meta: { sortKey: 'firstName' },
        cell: (c) => (
          <span>
            {c.getValue()}
            {c.row.original.email && <span className="block text-xs text-muted-foreground">{c.row.original.email}</span>}
          </span>
        ),
      }),
      col.accessor('department', { header: 'Department', cell: (c) => c.getValue() ?? dash }),
      col.accessor('designation', { header: 'Designation', cell: (c) => c.getValue() ?? dash }),
      col.accessor('dateOfJoining', { header: 'Joined', meta: { sortKey: 'dateOfJoining' }, cell: (c) => (c.getValue() ? <span className="whitespace-nowrap">{formatDate(c.getValue())}</span> : dash) }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
    ],
    [],
  );

  const filtered = lp.activeFilterCount > 0;
  const newButton = can('employees', 'create') && (
    <Button asChild icon={<AddIcon />}>
      <Link to="/employees/new">New employee</Link>
    </Button>
  );
  return (
    <PageContainer>
      <PageHeader
        title="Employees"
        description="Your people and their standing monthly pay, used to fill manual payroll runs."
        actions={
          <>
            {can('payroll', 'view') && (
              <Button variant="secondary" asChild icon={<PaymentIcon />}>
                <Link to="/employees/payroll">Payroll runs</Link>
              </Button>
            )}
            {newButton}
            {can('employees', 'export') && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More employee actions">
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuItem asChild>
                    <a href={EMPLOYEE_EXPORT_URL} download>
                      <DownloadIcon aria-hidden="true" /> Export as CSV
                    </a>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />
      <DataTable
        id="employees"
        caption="Employees list"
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
        rowClassName={(r) => (r.status === 'inactive' ? 'text-muted-foreground' : undefined)}
        toolbar={
          <>
            <TableSearch label="Search employees" placeholder="Name, number, email or designation" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter label="Status" value={f.status} onChange={(v) => { lp.update({ status: v }); }} options={EMPLOYEE_STATUSES} />
            {(departments.data?.length ?? 0) > 0 && (
              <TableFilter label="Department" value={f.department} onChange={(v) => { lp.update({ department: v }); }} options={(departments.data ?? []).map((d) => ({ value: d, label: d }))} />
            )}
            {filtered && (
              <Button variant="ghost" size="sm" onClick={lp.reset}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No employees match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={<EmployeesIcon />} title="No employees yet" description="Add your employees with their standing monthly pay, then run payroll for them." action={newButton} />
          )
        }
      />
    </PageContainer>
  );
}
