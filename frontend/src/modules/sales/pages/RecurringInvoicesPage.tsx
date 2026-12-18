import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { api, unwrap, unwrapPage } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { DataTable, TableFilter, TableSearch } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { CustomerSelect } from '@/components/forms/entity-selects';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { AddIcon, RecurringIcon, WarningIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { describeFrequency, type RecurringSummary } from '../recurring/recurring-model';

const col = createColumnHelper<RecurringSummary>();
const STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'stopped', label: 'Stopped' },
  { value: 'expired', label: 'Expired' },
];
type Status = 'active' | 'stopped' | 'expired';
const isStatus = (v: string | undefined): v is Status => STATUSES.some((s) => s.value === v);

/** Sales → Recurring invoices: the profiles, their schedule and next invoice date. */
export default function RecurringInvoicesPage() {
  const { can } = useSession();
  const lp = useListParams(['status', 'customerId']);
  const status = lp.filters.status;
  const customerId = lp.filters.customerId;
  const query = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(lp.search ? { search: lp.search } : {}),
    ...(isStatus(status) ? { status } : {}),
    ...(customerId ? { customerId } : {}),
  };
  const list = useQuery({
    queryKey: ['recurring_invoice', 'list', query],
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/recurring-invoices', { params: { query }, signal })),
    placeholderData: keepPreviousData,
  });
  const customerName = useQuery({
    queryKey: ['party-name', 'sale', customerId],
    queryFn: async ({ signal }) => (await unwrap(api.GET('/api/v1/customers/{id}', { params: { path: { id: customerId ?? '' } }, signal }))).displayName,
    enabled: !!customerId,
    staleTime: 5 * 60_000,
  });

  const columns = useMemo(() => {
    const dash = <span className="text-muted-foreground">—</span>;
    return [
      col.accessor('profileName', {
        header: 'Profile name',
        meta: { hideable: false },
        cell: (c) => (
          <span className="inline-flex items-center gap-1.5">
            <Link to={`/sales/recurring-invoices/${c.row.original.id}`} className="font-medium text-accent hover:underline">{c.getValue()}</Link>
            {c.row.original.lastError && (
              <span className="inline-flex items-center text-warning" title="The last invoice could not be made or approved">
                <WarningIcon aria-hidden="true" className="size-4" />
                <span className="sr-only">Needs attention: the last invoice could not be made or approved</span>
              </span>
            )}
          </span>
        ),
      }),
      col.accessor((r) => r.customer.displayName, { id: 'customer', header: 'Customer', cell: (c) => <Link to={`/customers/${c.row.original.customer.id}`} className="hover:underline">{c.getValue()}</Link> }),
      col.accessor((r) => describeFrequency(r.frequencyUnit, r.frequencyInterval), { id: 'frequency', header: 'Frequency' }),
      col.accessor('lastRunDate', { header: 'Last invoice', cell: (c) => { const v = c.getValue(); return v ? formatDate(v) : dash; } }),
      col.accessor('nextRunDate', { header: 'Next invoice', cell: (c) => { const v = c.getValue(); return v && c.row.original.status === 'active' ? formatDate(v) : dash; } }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
      col.accessor('total', { header: 'Amount', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
    ];
  }, []);

  const filtered = lp.activeFilterCount > 0;
  return (
    <PageContainer>
      <PageHeader
        title="Recurring invoices"
        description="Profiles that create invoices on a schedule — as drafts to review, or approved and posted automatically."
        actions={
          can('sales', 'create') && (
            <Button asChild icon={<AddIcon />}>
              <Link to={`/sales/recurring-invoices/new${customerId ? `?customerId=${customerId}` : ''}`}>New recurring invoice</Link>
            </Button>
          )
        }
      />
      <DataTable
        id="recurring_invoice"
        caption="Recurring invoices list"
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        toolbar={
          <>
            <TableSearch label="Search recurring invoices" placeholder="Profile name" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter label="Status" value={status} onChange={(v) => { lp.update({ status: v }); }} options={STATUSES} />
            <div className="w-56">
              <CustomerSelect
                aria-label="Filter by customer"
                value={customerId ?? null}
                selectedLabel={customerName.data}
                placeholder="All customers"
                clearable
                className="[&_button]:h-8"
                onChange={(v) => { lp.update({ customerId: v ?? undefined }); }}
              />
            </div>
            {filtered && <Button variant="ghost" size="sm" onClick={lp.reset}>Clear filters</Button>}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No recurring invoices match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={<RecurringIcon />}
              title="No recurring invoices yet"
              description="Set up a profile for invoices you raise on a schedule (rent, retainers, subscriptions) and CORREM BOOKS creates them for you."
              action={can('sales', 'create') && <Button asChild icon={<AddIcon />}><Link to="/sales/recurring-invoices/new">New recurring invoice</Link></Button>}
            />
          )
        }
      />
    </PageContainer>
  );
}
