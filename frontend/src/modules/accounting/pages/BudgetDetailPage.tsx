import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { AuditTrail } from '@/components/common/audit-trail';
import { Money } from '@/components/data-display/money';
import { ErrorState } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DeleteIcon, EditIcon, SuccessIcon, WarningIcon } from '@/constants/icons';
import { cn } from '@/utils/cn';
import { budgetApi, budgetKeys, type BudgetComparisonRow, type BudgetVarianceCell, type BudgetVsActuals } from '../budget-api';
import { BUDGET_SECTIONS, TONE_TEXT, percentText, periodLabel, varianceTone, type BudgetSection, type VarianceTone } from '../budget-grid';
import { BudgetChart } from '../components/BudgetChart';

type Kind = BudgetSection | 'net';

const TONE_CLASS: Readonly<Record<VarianceTone, string>> = {
  favourable: 'text-success',
  unfavourable: 'text-danger',
  on_budget: 'text-foreground-secondary',
  above_budget: 'text-foreground-secondary',
  below_budget: 'text-foreground-secondary',
};

/** A variance with its meaning in words and an icon, never colour alone. */
function Variance({ kind, value, className }: { kind: Kind; value: string; className?: string }) {
  const tone = varianceTone(kind, value);
  const Icon = tone === 'favourable' ? SuccessIcon : tone === 'unfavourable' ? WarningIcon : null;
  return (
    <span className={cn('inline-flex items-center justify-end gap-1 whitespace-nowrap', TONE_CLASS[tone], className)}>
      {Icon && <Icon className="size-3.5 shrink-0" aria-hidden="true" />}
      <Money value={value} />
      <span className="sr-only"> ({TONE_TEXT[tone]})</span>
    </span>
  );
}

const SECTION_TOTAL_LABEL: Readonly<Record<BudgetSection, string>> = {
  income: 'Total income',
  expense: 'Total expenses',
  asset: 'Total assets',
  liability: 'Total liabilities',
  equity: 'Total equity',
};

/**
 * Sections shown for a budget: income, expenses and net profit when it holds
 * profit-and-loss accounts (or nothing else), then each balance-sheet section
 * that has accounts.
 */
function sectionsOf(r: BudgetVsActuals): { pnl: boolean; balanceSheet: BudgetSection[]; cards: { key: Kind; label: string }[] } {
  const has = (s: BudgetSection) => r.accounts.some((a) => a.section === s);
  const balanceSheet = BUDGET_SECTIONS.filter((s) => s.group === 'balance_sheet' && has(s.key)).map((s) => s.key);
  const pnl = has('income') || has('expense') || balanceSheet.length === 0;
  const label = (k: BudgetSection) => BUDGET_SECTIONS.find((s) => s.key === k)?.label ?? k;
  const cards: { key: Kind; label: string }[] = [
    ...(pnl ? [{ key: 'income' as const, label: 'Income' }, { key: 'expense' as const, label: 'Expenses' }, { key: 'net' as const, label: 'Net profit/loss' }] : []),
    ...balanceSheet.map((k) => ({ key: k, label: label(k) })),
  ];
  return { pnl, balanceSheet, cards };
}

/** One budget: Budget vs Actuals per account and period (actuals from the ledger), a chart, and the edit / delete actions. */
export default function BudgetDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [through, setThrough] = useState<number | undefined>(undefined);
  const [chartChoice, setChartChoice] = useState<Kind | null>(null);
  const [deleting, setDeleting] = useState(false);
  const q = useQuery({ queryKey: budgetKeys.vsActuals(id, through), queryFn: ({ signal }) => budgetApi.vsActuals(id, through, signal), placeholderData: keepPreviousData });
  const budget = useQuery({ queryKey: budgetKeys.budget(id), queryFn: ({ signal }) => budgetApi.get(id, signal) });

  const remove = useMutation({
    mutationFn: () => budgetApi.delete(id),
    onSuccess: () => {
      qc.removeQueries({ queryKey: budgetKeys.budget(id) });
      void qc.invalidateQueries({ queryKey: budgetKeys.all });
      notify.success('Budget deleted', q.data?.budget.name);
      setDeleting(false);
      void navigate('/accounting/budgets');
    },
    onError: (err) => { notify.error(err, 'Budget not deleted'); },
  });

  const crumbs = [{ label: 'Accounting' }, { label: 'Budgets', to: '/accounting/budgets' }, { label: q.data?.budget.name ?? 'Budget' }];
  if (q.isPending) return <PageLoader />;
  if (q.isError) {
    return (
      <PageContainer>
        <PageHeader title="Budget" breadcrumbs={crumbs} />
        <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
      </PageContainer>
    );
  }

  const r = q.data;
  const included = r.periods.slice(0, r.through + 1);
  const fullYear = r.through === r.periods.length - 1;
  const rangeText = fullYear
    ? `the full year ${r.budget.fiscalYear.label}`
    : r.through === 0
      ? (r.periods[0]?.title ?? '')
      : `${r.periods[0]?.title ?? ''} to ${included[included.length - 1]?.title ?? ''}`;
  const sections = sectionsOf(r);
  const chartSection: Kind = chartChoice && sections.cards.some((c) => c.key === chartChoice) ? chartChoice : sections.pnl ? 'expense' : (sections.balanceSheet[0] ?? 'expense');
  const chartRow = r.totals[chartSection];
  const notes = budget.data?.notes;

  return (
    <PageContainer>
      <PageHeader
        title={r.budget.name}
        documentTitle={`${r.budget.name} · Budgets`}
        breadcrumbs={crumbs}
        status={<Badge tone="neutral">{periodLabel(r.budget.period)}</Badge>}
        description={`Financial year ${r.budget.fiscalYear.label} · Budget vs Actuals. Actual figures come from the ledger: every posted entry dated in the period, reversals included.`}
        actions={
          <>
            {can('accounting', 'edit') && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`/accounting/budgets/${r.budget.id}/edit`}>Edit</Link>
              </Button>
            )}
            {can('accounting', 'delete') && (
              <Button variant="outline" icon={<DeleteIcon />} onClick={() => { setDeleting(true); }}>
                Delete
              </Button>
            )}
          </>
        }
      />

      <div className="space-y-6">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="budget-through">Periods shown</Label>
            <NativeSelect
              id="budget-through"
              className="w-72"
              value={fullYear ? '' : String(r.through)}
              onChange={(e) => { setThrough(e.target.value === '' ? undefined : Number(e.target.value)); }}
            >
              {r.periods.slice(0, -1).map((p) => (
                <option key={p.index} value={String(p.index)}>
                  {p.index === 0 ? `${p.label} only` : `${r.periods[0]?.label ?? ''} to ${p.label}`}
                </option>
              ))}
              <option value="">Full year ({r.budget.fiscalYear.label})</option>
            </NativeSelect>
          </div>
          <p className="pb-2 text-sm text-muted-foreground" aria-live="polite">
            {q.isFetching ? 'Updating…' : `Showing ${rangeText}.`}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {sections.cards.map((s) => (
            <SummaryCard key={s.key} title={s.label} kind={s.key} cell={r.totals[s.key].total} />
          ))}
        </div>

        <Card>
          <CardHeader
            title="Budget and actual by period"
            description="Bars use the server’s figures; the table below lists every amount."
            action={
              <fieldset className="flex flex-wrap gap-1 rounded-md border border-border p-0.5">
                <legend className="sr-only">Section shown in the chart</legend>
                {sections.cards.map((s) => (
                  <label
                    key={s.key}
                    className={cn(
                      'relative cursor-pointer rounded px-2.5 py-1 text-[13px] font-medium has-focus-visible:outline-2 has-focus-visible:outline-accent',
                      chartSection === s.key ? 'bg-accent-soft text-accent' : 'text-foreground-secondary hover:bg-surface-hover',
                    )}
                  >
                    <input type="radio" name="budget-chart-section" value={s.key} checked={chartSection === s.key} onChange={() => { setChartChoice(s.key); }} className="sr-only" />
                    {s.label}
                  </label>
                ))}
              </fieldset>
            }
          />
          <CardBody>
            <BudgetChart
              caption={`${sections.cards.find((s) => s.key === chartSection)?.label ?? ''}: budget and actual per period`}
              points={included.map((p, i) => ({
                label: p.label,
                title: p.title,
                budget: chartRow.periods[i]?.budget ?? '0.00',
                actual: chartRow.periods[i]?.actual ?? '0.00',
                variance: chartRow.periods[i]?.variance ?? '0.00',
              }))}
            />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Budget vs Actuals" description="Variance = actual − budget. Variance % is of the budget (none when the budget is zero)." />
          <CardBody className="pb-2">
            {sections.pnl && (
              <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-foreground-secondary">
                <span className="inline-flex items-center gap-1.5 text-success"><SuccessIcon className="size-3.5" aria-hidden="true" /> Favourable</span>
                <span>more income, or less expense, than budgeted</span>
                <span className="inline-flex items-center gap-1.5 text-danger"><WarningIcon className="size-3.5" aria-hidden="true" /> Unfavourable</span>
                <span>less income, or more expense, than budgeted</span>
              </p>
            )}
            {sections.balanceSheet.length > 0 && (
              <p className="mt-1 text-[13px] text-foreground-secondary">
                Assets, liabilities and equity: actual is the net movement in the period from the ledger (assets: debits − credits; liabilities and equity: credits − debits), not the closing balance. A positive variance means the account moved more than budgeted; it is not marked favourable or unfavourable, and it never enters net profit.
              </p>
            )}
          </CardBody>
          <ComparisonTable r={r} included={included} pnl={sections.pnl} balanceSheet={sections.balanceSheet} />
        </Card>

        {notes && (
          <Card>
            <CardHeader title="Notes" />
            <CardBody><p className="text-sm whitespace-pre-line text-foreground-secondary">{notes}</p></CardBody>
          </Card>
        )}

        <AuditTrail entityType="budget" entityId={r.budget.id} />
      </div>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={`Delete the budget “${r.budget.name}”?`}
        description="The budget and its amounts are removed. Nothing in the books changes: budgets never post to the ledger."
        confirmLabel="Delete budget"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
    </PageContainer>
  );
}

function SummaryCard({ title, kind, cell }: { title: string; kind: Kind; cell: BudgetVarianceCell }) {
  const tone = varianceTone(kind, cell.variance);
  return (
    <Card>
      <CardBody className="space-y-2 pt-5">
        <h2 className="text-sm font-medium text-foreground-secondary">{title}</h2>
        <p className="text-2xl font-semibold text-foreground"><Money value={cell.actual} signed={kind !== 'income' && kind !== 'expense'} /></p>
        <p className="text-[13px] text-muted-foreground">
          Actual, against a budget of <Money value={cell.budget} />
        </p>
        <p className="flex flex-wrap items-center gap-2 text-[13px]">
          <Variance kind={kind} value={cell.variance} />
          <span className={TONE_CLASS[tone]}>{percentText(cell.variancePercent)}</span>
          <span className="text-foreground-secondary">{TONE_TEXT[tone]}</span>
        </p>
      </CardBody>
    </Card>
  );
}

function Cells({ kind, row, strong = false }: { kind: Kind; row: BudgetComparisonRow; strong?: boolean }) {
  return (
    <>
      {[...row.periods, row.total].map((c, i) => (
        <Fragment key={String(i)}>
          <td className="border-l border-border px-3 py-2 text-right whitespace-nowrap"><Money value={c.budget} signed={strong} /></td>
          <td className="px-3 py-2 text-right whitespace-nowrap"><Money value={c.actual} signed={strong} /></td>
          <td className="px-3 py-2 text-right"><Variance kind={kind} value={c.variance} /></td>
          <td className="px-3 py-2 text-right whitespace-nowrap tabular text-foreground-secondary">{percentText(c.variancePercent)}</td>
        </Fragment>
      ))}
    </>
  );
}

function ComparisonTable({ r, included, pnl, balanceSheet }: { r: BudgetVsActuals; included: BudgetVsActuals['periods']; pnl: boolean; balanceSheet: readonly BudgetSection[] }) {
  const groups = [...included.map((p) => ({ key: String(p.index), label: p.label, title: p.title })), { key: 'total', label: 'Total', title: 'Total of the periods shown' }];
  const width = 1 + groups.length * 4;
  const rows = (section: BudgetSection) =>
    r.accounts
      .filter((a) => a.section === section)
      .map((a) => (
        <tr key={a.accountId} className="border-b border-border">
          <th scope="row" className="sticky left-0 z-[1] min-w-56 bg-surface px-3 py-2 text-left font-medium">
            <Link to={`/accounting/chart-of-accounts/${a.accountId}`} className="text-accent hover:underline">{a.account.name}</Link>
            {a.account.code && <span className="ml-2 font-mono text-xs font-normal text-muted-foreground">{a.account.code}</span>}
            {!a.account.isActive && <Badge tone="warning" className="ml-2">Inactive</Badge>}
          </th>
          <Cells kind={section} row={a} />
        </tr>
      ));
  const header = (label: string) => (
    <tr className="border-b border-border">
      <th scope="rowgroup" colSpan={width} className="sticky left-0 bg-surface px-3 pt-4 pb-2 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">{label}</th>
    </tr>
  );
  const total = (label: string, kind: Kind, row: BudgetComparisonRow, strong = false) => (
    <tr className={cn('border-b border-border bg-surface-muted', strong ? 'font-semibold' : 'font-medium')}>
      <th scope="row" className="sticky left-0 z-[1] bg-surface-muted px-3 py-2 text-left">{label}</th>
      <Cells kind={kind} row={row} strong={strong} />
    </tr>
  );
  const shown = BUDGET_SECTIONS.filter((s) => (s.group === 'pnl' ? pnl : balanceSheet.includes(s.key)));
  return (
    <div className="relative overflow-x-auto border-t border-border scrollbar-thin">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Budget vs Actuals per account and period</caption>
        <thead className="bg-surface-muted text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          <tr className="border-b border-border">
            <th scope="col" rowSpan={2} className="sticky left-0 z-[2] bg-surface-muted px-3 py-2 text-left align-bottom">Account</th>
            {groups.map((g) => (
              <th key={g.key} scope="colgroup" colSpan={4} className="border-l border-border px-3 py-2 text-center whitespace-nowrap normal-case">
                <abbr title={g.title} className="no-underline">{g.label}</abbr>
              </th>
            ))}
          </tr>
          <tr className="border-b border-border">
            {groups.map((g) => (
              <SubHeaders key={g.key} />
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((s) => (
            <Fragment key={s.key}>
              {header(s.label)}
              {rows(s.key)}
              {total(SECTION_TOTAL_LABEL[s.key], s.key, r.totals[s.key])}
            </Fragment>
          ))}
        </tbody>
        {pnl && <tfoot>{total('Net profit/loss', 'net', r.totals.net, true)}</tfoot>}
      </table>
    </div>
  );
}

function SubHeaders() {
  return (
    <>
      <th scope="col" className="border-l border-border px-3 py-2 text-right">Budget</th>
      <th scope="col" className="px-3 py-2 text-right">Actual</th>
      <th scope="col" className="px-3 py-2 text-right">Variance</th>
      <th scope="col" className="px-3 py-2 text-right">Var %</th>
    </>
  );
}
