import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { Link } from 'react-router';
import { api, unwrapPage } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { DataTable, DateRangeFilter, TableFilter } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { AddIcon, TransferIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { formatMoney } from '@/utils/money';
import { bankKeys, useAccountNames, useBankAccounts, type BankTransfer, type TransferQuery } from '../api';

const col = createColumnHelper<BankTransfer>();
const dash = <span className="text-muted-foreground">—</span>;

/** Money moved between the organisation's own accounts, newest first. */
export default function TransfersPage() {
  const { can } = useSession();
  const lp = useListParams(['accountId', 'from', 'to'], { pageSize: 25 });
  const name = useAccountNames();
  const accounts = useBankAccounts();
  const query: TransferQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(lp.filters.accountId ? { accountId: lp.filters.accountId } : {}),
    ...(lp.filters.from ? { from: lp.filters.from } : {}),
    ...(lp.filters.to ? { to: lp.filters.to } : {}),
  };
  const list = useQuery({
    queryKey: bankKeys.transferList(query),
    queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/bank-transfers', { params: { query }, signal })),
    placeholderData: keepPreviousData,
  });

  const columns = [
    col.accessor('transferDate', {
      header: 'Date',
      meta: { hideable: false },
      cell: (c) => (
        <Link to={`/banking/transfers/${c.row.original.id}`} className="font-medium whitespace-nowrap text-accent hover:underline">
          {formatDate(c.getValue())}
          <span className="sr-only">, transfer of {formatMoney(c.row.original.amount)}</span>
        </Link>
      ),
    }),
    col.accessor('fromAccountId', { header: 'From', cell: (c) => name(c.getValue()) ?? 'Account' }),
    col.accessor('toAccountId', { header: 'To', cell: (c) => name(c.getValue()) ?? 'Account' }),
    col.accessor('reference', { header: 'Reference', cell: (c) => c.getValue() ?? dash }),
    col.accessor('description', { header: 'Description', cell: (c) => <span className="line-clamp-2 max-w-72">{c.getValue() ?? '—'}</span> }),
    col.accessor('amount', { header: 'Amount', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
    col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} label={c.getValue() === 'void' ? 'Void' : 'Posted'} /> }),
  ];

  const filtered = lp.activeFilterCount > 0;
  return (
    <PageContainer>
      <PageHeader
        title="Transfers"
        description="Money moved between your own bank, card and cash accounts. Recording a transfer does not move money at the bank."
        breadcrumbs={[{ label: 'Banking', to: '/banking' }, { label: 'Transfers' }]}
        actions={
          can('banking', 'create') && (
            <Button asChild icon={<AddIcon />}>
              <Link to="/banking/transfers/new">New transfer</Link>
            </Button>
          )
        }
      />
      <DataTable
        id="bank-transfers"
        caption="Transfers between own accounts"
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        rowClassName={(r) => (r.status === 'void' ? '[&_td]:text-muted-foreground' : undefined)}
        toolbar={
          <>
            <TableFilter
              label="Account"
              value={lp.filters.accountId}
              onChange={(v) => { lp.update({ accountId: v }); }}
              options={(accounts.data ?? []).map((a) => ({ value: a.accountId, label: a.isActive ? a.name : `${a.name} (inactive)` }))}
            />
            <DateRangeFilter from={lp.filters.from} to={lp.filters.to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />
            {filtered && <Button variant="ghost" size="sm" onClick={lp.reset}>Clear filters</Button>}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No transfers match" description="Try another account or date range." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={<TransferIcon />}
              title="No transfers yet"
              description="Record money moved between two of your accounts, e.g. a cash deposit into the bank or a credit card bill paid from the bank."
              action={can('banking', 'create') && <Button asChild icon={<AddIcon />}><Link to="/banking/transfers/new">New transfer</Link></Button>}
            />
          )
        }
      />
    </PageContainer>
  );
}
