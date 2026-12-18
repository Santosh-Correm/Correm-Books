import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DataTable, TableFilter } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { AddIcon, BalanceIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { budgetApi, budgetKeys, type BudgetListQuery, type BudgetSummary } from '../budget-api';
import { periodLabel } from '../budget-grid';

const col = createColumnHelper<BudgetSummary>();
const YEAR = /^\d{4}$/;

/** Budgets (Zoho's Accountant → Budgets): planned amounts per account (income, expense, asset, liability, equity) per financial year. */
export default function BudgetsPage() {
  const { can } = useSession();
  const lp = useListParams(['fiscalYear']);
  const fiscalYear = lp.filters.fiscalYear && YEAR.test(lp.filters.fiscalYear) ? Number(lp.filters.fiscalYear) : undefined;
  const query: BudgetListQuery = fiscalYear === undefined ? {} : { fiscalYear };
  const list = useQuery({ queryKey: budgetKeys.list(query), queryFn: ({ signal }) => budgetApi.list(query, signal), placeholderData: keepPreviousData });
  const years = useQuery({ queryKey: budgetKeys.fiscalYears, queryFn: ({ signal }) => budgetApi.fiscalYears(signal), staleTime: 5 * 60_000 });

  const yearOptions = useMemo(() => (years.data?.years ?? []).map((y) => ({ value: String(y.startYear), label: y.label })).reverse(), [years.data]);

  const columns = useMemo(
    () => [
      col.accessor('name', {
        header: 'Name',
        meta: { hideable: false },
        cell: (c) => (
          <Link to={`/accounting/budgets/${c.row.original.id}`} className="font-medium text-accent hover:underline">
            {c.getValue()}
          </Link>
        ),
      }),
      col.accessor((r) => r.fiscalYear.label, { id: 'fiscalYear', header: 'Financial year', cell: (c) => <span className="whitespace-nowrap">{c.getValue()}</span> }),
      col.accessor('period', { header: 'Period', cell: (c) => periodLabel(c.getValue()) }),
      col.accessor('accountCount', { header: 'Accounts', meta: { numeric: true }, cell: (c) => c.getValue() }),
      col.accessor('incomeTotal', { header: 'Budgeted income', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
      col.accessor('expenseTotal', { header: 'Budgeted expenses', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
      col.accessor('netTotal', { header: 'Net profit/loss', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} signed /> }),
    ],
    [],
  );

  const newButton = can('accounting', 'create') && (
    <Button asChild icon={<AddIcon />}>
      <Link to="/accounting/budgets/new">New budget</Link>
    </Button>
  );

  return (
    <PageContainer>
      <PageHeader
        title="Budgets"
        description="Plan amounts per account for a financial year (income and expenses, and optionally assets, liabilities and equity), then compare them with the actual figures in your books."
        breadcrumbs={[{ label: 'Accounting' }, { label: 'Budgets' }]}
        actions={newButton}
      />
      <DataTable
        id="budgets"
        caption="Budgets"
        columns={columns}
        data={list.data}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        rowKey={(r) => r.id}
        toolbar={
          <>
            <TableFilter label="Financial year" value={fiscalYear === undefined ? undefined : String(fiscalYear)} onChange={(v) => { lp.update({ fiscalYear: v }); }} options={yearOptions} />
            {fiscalYear !== undefined && (
              <Button variant="ghost" size="sm" onClick={lp.reset}>
                Clear filters
              </Button>
            )}
          </>
        }
        empty={
          fiscalYear !== undefined ? (
            <EmptyState title="No budgets for this financial year" description="Choose another year or clear the filter." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState
              icon={<BalanceIcon />}
              title="No budgets yet"
              description="A budget sets the amounts you expect to earn and spend per account and month, quarter, half-year or year. Budget vs Actuals then shows how the books compare."
              action={newButton}
            />
          )
        }
      />
    </PageContainer>
  );
}
