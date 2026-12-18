import { Link } from 'react-router';
import { sourceLabel, sourcePath } from '@/components/common/source-links';
import { Pagination } from '@/components/data-display/data-table';
import { LedgerAmount, Money } from '@/components/data-display/money';
import { EmptyState, InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { AccountingIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { useGeneralLedger, useTrialBalance } from '../api';
import { ReportFrame } from './report-frame';
import { ReportHeading, accountName } from './statement';
import { ledgerHref, type ViewProps } from './view-props';

const TYPE_ORDER = ['asset', 'liability', 'equity', 'income', 'expense'];
const TYPE_LABEL: Record<string, string> = { asset: 'Assets', liability: 'Liabilities', equity: 'Equity', income: 'Income', expense: 'Expenses' };

const th = 'h-10 px-4 text-left text-xs font-semibold tracking-wide whitespace-nowrap text-muted-foreground uppercase';
const num = 'px-4 py-2 text-right whitespace-nowrap tabular';

/** Trial balance: every account's debit or credit balance as of a date, grouped by account type. */
export function TrialBalanceView({ applied, enabled, showCodes, organisation, title }: ViewProps) {
  const q = useTrialBalance(applied.asOf, enabled);
  return (
    <ReportFrame query={q} enabled={enabled}>
      {(r) => {
        const types = [...TYPE_ORDER.filter((t) => r.rows.some((x) => x.type === t)), ...new Set(r.rows.map((x) => x.type).filter((t) => !TYPE_ORDER.includes(t)))];
        const subtitle = `As of ${formatDate(r.asOf)}`;
        return (
          <>
            <ReportHeading organisation={organisation} title={title} subtitle={subtitle} />
            <div className="px-5 pt-4">
              {r.balanced ? (
                <InlineAlert tone="success" title="Balanced">Total debits equal total credits.</InlineAlert>
              ) : (
                <InlineAlert tone="warning" title="Does not balance">
                  Total debits (<Money value={r.totalDebit} />) and total credits (<Money value={r.totalCredit} />) differ.
                </InlineAlert>
              )}
            </div>
            <div className="mt-4 w-full overflow-x-auto scrollbar-thin">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">{`${title}, ${subtitle}`}</caption>
                <thead className="bg-surface-muted">
                  <tr className="border-b border-border">
                    <th scope="col" className={`${th} pl-5`}>Account</th>
                    <th scope="col" className={`${th} text-right`}>Debit</th>
                    <th scope="col" className={`${th} pr-5 text-right`}>Credit</th>
                  </tr>
                </thead>
                {r.rows.length === 0 && (
                  <tbody>
                    <tr>
                      <td colSpan={3} className="px-5 py-8 text-center text-muted-foreground">No account has a balance on this date.</td>
                    </tr>
                  </tbody>
                )}
                {types.map((t) => (
                  <tbody key={t}>
                    <tr className="border-b border-border bg-surface">
                      <th scope="rowgroup" colSpan={3} className="px-5 py-2.5 text-left font-semibold text-foreground">
                        {TYPE_LABEL[t] ?? t}
                      </th>
                    </tr>
                    {r.rows
                      .filter((x) => x.type === t)
                      .map((x) => (
                        <tr key={x.accountId} className="border-b border-border/60 hover:bg-surface-muted">
                          <th scope="row" className="py-2 pr-4 pl-9 text-left font-normal">
                            <Link to={ledgerHref(x.accountId, { to: r.asOf })} className="text-accent hover:underline">
                              {accountName(x, showCodes)}
                            </Link>
                            <span className="ml-2 text-xs text-muted-foreground">{x.subtype.replace(/_/g, ' ')}</span>
                          </th>
                          <td className={num}><LedgerAmount value={x.debit} /></td>
                          <td className={`${num} pr-5`}><LedgerAmount value={x.credit} /></td>
                        </tr>
                      ))}
                  </tbody>
                ))}
                <tfoot>
                  <tr className="border-t-2 border-border-strong bg-surface-hover font-semibold">
                    <th scope="row" className="px-5 py-2.5 text-left">Total</th>
                    <td className={num}><Money value={r.totalDebit} /></td>
                    <td className={`${num} pr-5`}><Money value={r.totalCredit} /></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        );
      }}
    </ReportFrame>
  );
}

/** General ledger of one account: opening balance, every posting with running balance, closing balance (paginated). */
export function GeneralLedgerView({ applied, enabled, showCodes, organisation, title, onPage }: ViewProps & { onPage: (page: number, pageSize?: number) => void }) {
  const hasAccount = !!applied.accountId;
  const q = useGeneralLedger({ accountId: applied.accountId, from: applied.from, to: applied.to, page: applied.page, pageSize: applied.pageSize }, enabled && hasAccount);
  if (!hasAccount) {
    return (
      <Card>
        <EmptyState
          icon={<AccountingIcon />}
          title="Choose an account"
          description="Pick an account above and run the report, or open an account from the trial balance or another statement."
          action={
            <Button asChild variant="secondary">
              <Link to="/reports/trial-balance">Open the trial balance</Link>
            </Button>
          }
        />
      </Card>
    );
  }
  return (
    <ReportFrame query={q} enabled={enabled}>
      {({ ledger: r, meta }) => {
        const subtitle = `${accountName(r.account, showCodes)} · From ${formatDate(r.from)} to ${formatDate(r.to)}`;
        return (
          <>
            <ReportHeading organisation={organisation} title={title} subtitle={subtitle}>
              <p className="mt-1 text-xs text-muted-foreground">
                {r.account.type.replace(/_/g, ' ')} · {r.account.subtype.replace(/_/g, ' ')} · balances in the account's normal direction (debit for assets and expenses, credit for liabilities,
                equity and income)
              </p>
            </ReportHeading>
            <div className="w-full overflow-x-auto scrollbar-thin">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">{`${title}: ${subtitle}`}</caption>
                <thead className="bg-surface-muted">
                  <tr className="border-b border-border">
                    <th scope="col" className={`${th} pl-5`}>Date</th>
                    <th scope="col" className={th}>Transaction</th>
                    <th scope="col" className={th}>Description</th>
                    <th scope="col" className={`${th} text-right`}>Debit</th>
                    <th scope="col" className={`${th} text-right`}>Credit</th>
                    <th scope="col" className={`${th} pr-5 text-right`}>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-border bg-surface-muted/60">
                    <td className="py-2 pr-4 pl-5 whitespace-nowrap">{formatDate(r.from)}</td>
                    <th scope="row" colSpan={4} className="px-4 py-2 text-left font-medium">Opening balance</th>
                    <td className={`${num} pr-5 font-medium`}><Money value={r.openingBalance} /></td>
                  </tr>
                  {r.lines.map((l, i) => {
                    const to = sourcePath(l.source.type, l.source.id);
                    return (
                      <tr key={`${l.journalEntryId}-${String(i)}`} className="border-b border-border/60 hover:bg-surface-muted">
                        <td className="py-2 pr-4 pl-5 whitespace-nowrap">{formatDate(l.date)}</td>
                        <td className="px-4 py-2">
                          <span className="text-foreground">{sourceLabel(l.source.type)}</span>
                          {l.source.number && (to ? <> · <Link to={to} className="font-medium text-accent hover:underline">{l.source.number}</Link></> : <> · {l.source.number}</>)}
                          <span className="block text-xs text-muted-foreground">
                            Journal {l.entryNumber}
                            {l.customerId && <> · <Link to={`/customers/${l.customerId}`} className="text-accent hover:underline">customer</Link></>}
                            {l.vendorId && <> · <Link to={`/vendors/${l.vendorId}`} className="text-accent hover:underline">vendor</Link></>}
                          </span>
                        </td>
                        <td className="max-w-80 px-4 py-2 text-muted-foreground">{l.description ?? ''}</td>
                        <td className={num}><LedgerAmount value={l.debit} /></td>
                        <td className={num}><LedgerAmount value={l.credit} /></td>
                        <td className={`${num} pr-5`}><Money value={l.balance} /></td>
                      </tr>
                    );
                  })}
                  {r.lines.length === 0 && (
                    <tr className="border-b border-border">
                      <td colSpan={6} className="px-5 py-8 text-center text-muted-foreground">No postings to this account in this period.</td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border-strong bg-surface-hover font-semibold">
                    <td className="py-2.5 pr-4 pl-5 whitespace-nowrap">{formatDate(r.to)}</td>
                    <th scope="row" colSpan={4} className="px-4 py-2.5 text-left">Closing balance</th>
                    <td className={`${num} pr-5`}><Money value={r.closingBalance} /></td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {meta.totalPages > 1 && (
              <div className="print-hidden">
                <Pagination meta={meta} onPageChange={(p) => { onPage(p); }} onPageSizeChange={(s) => { onPage(1, s); }} />
              </div>
            )}
            {meta.totalPages > 1 && (
              <p className="hidden px-5 py-3 text-xs text-muted-foreground print:block">
                Page {meta.page} of {meta.totalPages} ({meta.total} postings). Download the CSV for every line.
              </p>
            )}
          </>
        );
      }}
    </ReportFrame>
  );
}
