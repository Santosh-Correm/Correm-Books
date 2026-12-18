import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DataTable, DateRangeFilter, TableFilter } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { AccountingIcon, AddIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { accountingApi, accountName, keys, SOURCE_MODULES, type JournalEntry, type JournalListQuery } from '../api';
import { AccountPicker } from '../components/AccountPicker';
import { SourceCell } from '../components/LedgerTable';

const col = createColumnHelper<JournalEntry>();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Every journal entry, from every module (Zoho's Manual Journals, widened to all sources). */
export default function JournalsPage() {
  const { can } = useSession();
  const lp = useListParams(['sourceModule', 'accountId', 'from', 'to']);
  const { sourceModule, accountId, from, to } = lp.filters;
  const query: JournalListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(sourceModule ? { sourceModule } : {}),
    ...(accountId && UUID.test(accountId) ? { accountId } : {}),
    ...(from && ISO.test(from) ? { from } : {}),
    ...(to && ISO.test(to) ? { to } : {}),
  };
  const list = useQuery({ queryKey: keys.journalList(query), queryFn: ({ signal }) => accountingApi.listJournals(query, signal), placeholderData: keepPreviousData });
  const account = useQuery({ queryKey: keys.account(query.accountId ?? ''), queryFn: ({ signal }) => accountingApi.getAccount(query.accountId ?? '', signal), enabled: !!query.accountId });

  const columns = useMemo(
    () => [
      col.accessor('date', { header: 'Date', meta: { hideable: false }, cell: (c) => <span className="whitespace-nowrap">{formatDate(c.getValue())}</span> }),
      col.accessor('entryNumber', {
        header: 'Journal',
        meta: { hideable: false },
        cell: (c) => (
          <Link to={`/accounting/journals/${c.row.original.id}`} className="font-medium text-accent hover:underline">
            #{c.getValue()}
          </Link>
        ),
      }),
      col.display({ id: 'source', header: 'Transaction', cell: (c) => <SourceCell source={c.row.original.source} journalId={c.row.original.id} /> }),
      col.accessor('reference', { header: 'Reference', cell: (c) => c.getValue() ?? <span className="text-muted-foreground">—</span> }),
      col.accessor('description', {
        header: 'Notes',
        cell: (c) => <span className="block max-w-80 truncate text-muted-foreground" title={c.getValue() ?? undefined}>{c.getValue() ?? '—'}</span>,
      }),
      col.accessor('total', { header: 'Amount', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
      col.display({
        id: 'status',
        header: 'Status',
        cell: (c) => (c.row.original.reversalOfId ? <StatusBadge status="reversed" label="Reversal" /> : <StatusBadge status="posted" />),
      }),
    ],
    [],
  );

  const filtered = lp.activeFilterCount > 0;
  return (
    <PageContainer>
      <PageHeader
        title="Journals"
        description="Every entry in the ledger: manual journals and the postings made by invoices, bills, payments, expenses and banking."
        breadcrumbs={[{ label: 'Accounting' }, { label: 'Journals' }]}
        actions={
          can('accounting', 'create') && (
            <Button asChild icon={<AddIcon />}>
              <Link to="/accounting/journals/new">New manual journal</Link>
            </Button>
          )
        }
      />
      <DataTable
        id="journals"
        caption="Journal entries"
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        rowClassName={(r) => (r.reversalOfId ? 'text-foreground-secondary' : undefined)}
        toolbar={
          <>
            <TableFilter label="Source" value={sourceModule} onChange={(v) => { lp.update({ sourceModule: v }); }} options={SOURCE_MODULES} />
            <AccountPicker
              aria-label="Filter by account"
              className="w-64"
              includeInactive
              clearable
              placeholder="Account: all"
              value={query.accountId ?? null}
              selectedLabel={account.data ? accountName(account.data) : undefined}
              onChange={(v) => { lp.update({ accountId: v ?? undefined }); }}
            />
            <DateRangeFilter from={from} to={to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />
            {filtered && (
              <Button variant="ghost" size="sm" onClick={lp.reset}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No journal entries match" description="Try other filters or clear them." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={<AccountingIcon />}
              title="No journal entries yet"
              description="Entries appear here when documents are approved or a manual journal is posted."
              action={
                can('accounting', 'create') && (
                  <Button asChild icon={<AddIcon />}>
                    <Link to="/accounting/journals/new">New manual journal</Link>
                  </Button>
                )
              }
            />
          )
        }
      />
    </PageContainer>
  );
}
