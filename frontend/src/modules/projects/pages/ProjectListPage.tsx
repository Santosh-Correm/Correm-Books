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
import { AddIcon, PendingIcon, ProjectsIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { BILLING_METHODS, billingMethodLabel, PROJECT_STATUSES, projectApi, projectKeys, type BillingMethod, type ProjectListQuery, type ProjectSummary } from '../api';
import { formatMinutes } from '../lib/duration';

const col = createColumnHelper<ProjectSummary>();
const dash = <span className="text-muted-foreground">—</span>;
const METHOD_VALUES: ReadonlySet<string> = new Set(BILLING_METHODS.map((b) => b.value));

/** All projects (Zoho's Projects list): customer, billing method, logged and unbilled hours. */
export default function ProjectListPage() {
  const { can } = useSession();
  const lp = useListParams(['status', 'billingMethod']);
  const f = lp.filters;
  const query: ProjectListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(lp.search ? { search: lp.search.slice(0, 50) } : {}),
    ...(f.status === 'active' || f.status === 'inactive' ? { status: f.status } : {}),
    ...(f.billingMethod && METHOD_VALUES.has(f.billingMethod) ? { billingMethod: f.billingMethod as BillingMethod } : {}),
  };
  const list = useQuery({ queryKey: projectKeys.list(query), queryFn: ({ signal }) => projectApi.list(query, signal), placeholderData: keepPreviousData });

  const columns = useMemo(
    () => [
      col.accessor('projectName', {
        header: 'Project name',
        meta: { hideable: false },
        cell: (c) => (
          <span>
            <Link to={`/projects/${c.row.original.id}`} className="font-medium text-accent hover:underline">
              {c.getValue()}
            </Link>
            {c.row.original.projectCode && <span className="block text-xs text-muted-foreground">{c.row.original.projectCode}</span>}
          </span>
        ),
      }),
      col.accessor((r) => r.customer.displayName, { id: 'customer', header: 'Customer name' }),
      col.accessor('billingMethod', { header: 'Billing method', cell: (c) => billingMethodLabel(c.getValue()) }),
      col.accessor('loggedMinutes', { header: 'Logged hours', meta: { numeric: true }, cell: (c) => (c.getValue() > 0 ? formatMinutes(c.getValue()) : dash) }),
      col.accessor('unbilledMinutes', {
        header: 'Unbilled hours',
        meta: { numeric: true },
        cell: (c) => (c.row.original.billingMethod === 'fixed_cost' ? <span className="text-muted-foreground">Fixed cost</span> : c.getValue() > 0 ? formatMinutes(c.getValue()) : dash),
      }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
    ],
    [],
  );

  const filtered = lp.activeFilterCount > 0;
  const newButton = can('projects', 'create') && (
    <Button asChild icon={<AddIcon />}>
      <Link to="/projects/new">New project</Link>
    </Button>
  );
  return (
    <PageContainer>
      <PageHeader
        title="Projects"
        description="Work you do for customers: tasks, staff, logged time and invoicing by fixed cost or hours."
        actions={
          <>
            <Button variant="outline" asChild icon={<PendingIcon />}>
              <Link to="/projects/timesheets">Timesheets</Link>
            </Button>
            {newButton}
          </>
        }
      />
      <DataTable
        id="projects"
        caption="Projects list"
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        rowClassName={(r) => (r.status === 'inactive' ? 'text-muted-foreground' : undefined)}
        toolbar={
          <>
            <TableSearch label="Search projects" placeholder="Project name or code" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter label="Status" value={f.status} onChange={(v) => { lp.update({ status: v }); }} options={PROJECT_STATUSES} />
            <TableFilter label="Billing method" value={f.billingMethod} onChange={(v) => { lp.update({ billingMethod: v }); }} options={BILLING_METHODS} />
            {filtered && (
              <Button variant="ghost" size="sm" onClick={lp.reset}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No projects match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={<ProjectsIcon />} title="No projects yet" description="Create a project for a customer, add its tasks and staff, log time and invoice it." action={newButton} />
          )
        }
      />
    </PageContainer>
  );
}
