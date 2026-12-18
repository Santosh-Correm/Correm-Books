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
import { VendorSelect } from '@/components/forms/entity-selects';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { AddIcon, RecurringIcon, WarningIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import type { RecurringBillSummary } from '../recurring/recurring-bill-model';

const BASE = '/purchases/recurring-bills';
const col = createColumnHelper<RecurringBillSummary>();
const STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'stopped', label: 'Stopped' },
  { value: 'expired', label: 'Expired' },
];
type Status = 'active' | 'stopped' | 'expired';
const isStatus = (v: string | undefined): v is Status => STATUSES.some((s) => s.value === v);

/** Purchases → Recurring bills: the profiles, their schedule and next bill date. */
export default function RecurringBillsPage() {
  const { can } = useSession();
  const lp = useListParams(['status', 'vendorId']);
  const status = lp.filters.status;
  const vendorId = lp.filters.vendorId;
  const query = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(lp.search ? { search: lp.search } : {}),
    ...(isStatus(status) ? { status } : {}),
    ...(vendorId ? { vendorId } : {}),
  };
  const list = useQuery({
    queryKey: ['recurring_bill', 'list', query],
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/recurring-bills', { params: { query }, signal })),
    placeholderData: keepPreviousData,
  });
  const vendorName = useQuery({
    queryKey: ['party-name', 'purchase', vendorId],
    queryFn: async ({ signal }) => (await unwrap(api.GET('/api/v1/vendors/{id}', { params: { path: { id: vendorId ?? '' } }, signal }))).displayName,
    enabled: !!vendorId,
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
            <Link to={`${BASE}/${c.row.original.id}`} className="font-medium text-accent hover:underline">{c.getValue()}</Link>
            {c.row.original.lastError && (
              <span className="inline-flex items-center text-warning" title="The last bill could not be made or approved">
                <WarningIcon aria-hidden="true" className="size-4" />
                <span className="sr-only">Needs attention: the last bill could not be made or approved</span>
              </span>
            )}
          </span>
        ),
      }),
      col.accessor((r) => r.vendor.displayName, { id: 'vendor', header: 'Vendor', cell: (c) => <Link to={`/vendors/${c.row.original.vendor.id}`} className="hover:underline">{c.getValue()}</Link> }),
      col.accessor('schedule', { header: 'Frequency' }),
      col.accessor('lastRunDate', { header: 'Last bill', cell: (c) => { const v = c.getValue(); return v ? formatDate(v) : dash; } }),
      col.accessor('nextRunDate', { header: 'Next bill', cell: (c) => { const v = c.getValue(); return v && c.row.original.status === 'active' ? formatDate(v) : dash; } }),
      col.accessor('autoApprove', { header: 'Bills created as', cell: (c) => (c.getValue() ? 'Open (approved)' : 'Drafts') }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
      col.accessor('total', { header: 'Amount', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
    ];
  }, []);

  const filtered = lp.activeFilterCount > 0;
  return (
    <PageContainer>
      <PageHeader
        title="Recurring bills"
        description="Profiles that create vendor bills on a schedule (rent, subscriptions, retainers). Bills are created as Open (approved and posted), as in Zoho Books, or as drafts to review."
        actions={
          can('purchases', 'create') && (
            <Button asChild icon={<AddIcon />}>
              <Link to={`${BASE}/new${vendorId ? `?vendorId=${vendorId}` : ''}`}>New recurring bill</Link>
            </Button>
          )
        }
      />
      <DataTable
        id="recurring_bill"
        caption="Recurring bills list"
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
            <TableSearch label="Search recurring bills" placeholder="Profile name or number" value={lp.search} onChange={(search) => { lp.update({ search }); }} />
            <TableFilter label="Status" value={status} onChange={(v) => { lp.update({ status: v }); }} options={STATUSES} />
            <div className="w-56">
              <VendorSelect
                aria-label="Filter by vendor"
                value={vendorId ?? null}
                selectedLabel={vendorName.data}
                placeholder="All vendors"
                clearable
                className="[&_button]:h-8"
                onChange={(v) => { lp.update({ vendorId: v ?? undefined }); }}
              />
            </div>
            {filtered && <Button variant="ghost" size="sm" onClick={lp.reset}>Clear filters</Button>}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No recurring bills match" description="Try another search or clear the filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={<RecurringIcon />}
              title="No recurring bills yet"
              description="Set up a profile for bills a vendor sends you on a schedule (rent, internet, maintenance) and CORREM BOOKS creates them for you."
              action={can('purchases', 'create') && <Button asChild icon={<AddIcon />}><Link to={`${BASE}/new`}>New recurring bill</Link></Button>}
            />
          )
        }
      />
    </PageContainer>
  );
}
