import { Fragment } from 'react';
import { Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { formatDate } from '@/utils/dates';
import { useBalanceSheet, useCashFlow, useProfitAndLoss } from '../api';
import { ReportFrame } from './report-frame';
import { AccountRow, GroupHeadingRow, ReportHeading, SectionRows, StatementTable, TotalRow } from './statement';
import { ledgerHref, type ViewProps } from './view-props';

const range = (from: string, to: string) => `From ${formatDate(from)} to ${formatDate(to)}`;

/** Profit and loss: sections as returned, with the backend's gross, operating and net profit. */
export function ProfitAndLossView({ applied, enabled, showCodes, organisation, title }: ViewProps) {
  const q = useProfitAndLoss({ from: applied.from, to: applied.to }, enabled);
  return (
    <ReportFrame query={q} enabled={enabled}>
      {(r) => {
        const href = (id: string) => ledgerHref(id, { from: r.from, to: r.to });
        const keys = new Set(r.sections.map((s) => s.key));
        return (
          <>
            <ReportHeading organisation={organisation} title={title} subtitle={range(r.from, r.to)} />
            <StatementTable caption={`${title}, ${range(r.from, r.to)}`}>
              {r.sections.map((s) => (
                <Fragment key={s.key}>
                  <SectionRows section={s} ledgerHref={href} showCodes={showCodes} />
                  {s.key === 'cost_of_goods_sold' && (
                    <tbody>
                      <TotalRow label="Gross profit" value={r.grossProfit} tone="result" />
                    </tbody>
                  )}
                  {s.key === 'operating_expense' && (
                    <tbody>
                      <TotalRow label="Operating profit" value={r.operatingProfit} tone="result" />
                    </tbody>
                  )}
                </Fragment>
              ))}
              <tbody>
                {!keys.has('cost_of_goods_sold') && <TotalRow label="Gross profit" value={r.grossProfit} tone="result" />}
                {!keys.has('operating_expense') && <TotalRow label="Operating profit" value={r.operatingProfit} tone="result" />}
                <TotalRow label="Net profit / (loss)" value={r.netProfit} tone="grand" />
              </tbody>
            </StatementTable>
          </>
        );
      }}
    </ReportFrame>
  );
}

/** Balance sheet as of a date; earnings not yet closed to equity are shown as the backend's computed lines. */
export function BalanceSheetView({ applied, enabled, showCodes, organisation, title }: ViewProps) {
  const q = useBalanceSheet(applied.asOf, enabled);
  return (
    <ReportFrame query={q} enabled={enabled}>
      {(r) => {
        const href = (id: string) => ledgerHref(id, { from: r.financialYearStart, to: r.asOf });
        const subtitle = `As of ${formatDate(r.asOf)}`;
        return (
          <>
            <ReportHeading organisation={organisation} title={title} subtitle={subtitle} />
            <div className="px-5 pt-4 print:px-0">
              {r.balanced ? (
                <InlineAlert tone="success" title="Balanced">
                  Total assets equal total liabilities and equity.
                </InlineAlert>
              ) : (
                <InlineAlert tone="warning" title="Does not balance">
                  Total assets (<Money value={r.assets.total} />) differ from total liabilities and equity (<Money value={r.totalLiabilitiesAndEquity} />). Check the trial balance
                  and recent manual journals.
                </InlineAlert>
              )}
            </div>
            <div className="mt-4">
              <StatementTable caption={`${title}, ${subtitle}`}>
                <tbody>
                  <GroupHeadingRow label="Assets" level={0} />
                </tbody>
                {r.assets.sections.map((s) => (
                  <SectionRows key={s.key} section={s} ledgerHref={href} showCodes={showCodes} />
                ))}
                <tbody>
                  <TotalRow label="Total assets" value={r.assets.total} tone="grand" />
                  <GroupHeadingRow label="Liabilities and equity" level={0} />
                </tbody>
                {r.liabilities.sections.map((s) => (
                  <SectionRows key={s.key} section={s} ledgerHref={href} showCodes={showCodes} />
                ))}
                <tbody>
                  <TotalRow label="Total liabilities" value={r.liabilities.total} tone="result" />
                </tbody>
                <tbody>
                  <GroupHeadingRow label="Equity" />
                  {r.equity.accounts.map((a) => (
                    <AccountRow key={a.accountId} line={a} href={href(a.accountId)} showCodes={showCodes} />
                  ))}
                  <tr className="border-b border-border/60">
                    <th scope="row" className="py-2 pr-4 pl-9 text-left font-normal text-foreground">
                      Earnings of prior years <span className="text-xs text-muted-foreground">(computed, not yet transferred to equity)</span>
                    </th>
                    <td className="px-5 py-2 text-right whitespace-nowrap tabular">
                      <Money value={r.equity.priorYearsEarnings} />
                    </td>
                  </tr>
                  <tr className="border-b border-border/60">
                    <th scope="row" className="py-2 pr-4 pl-9 text-left font-normal text-foreground">
                      Current year earnings <span className="text-xs text-muted-foreground">(since {formatDate(r.financialYearStart)})</span>
                    </th>
                    <td className="px-5 py-2 text-right whitespace-nowrap tabular">
                      <Money value={r.equity.currentYearEarnings} />
                    </td>
                  </tr>
                  <TotalRow label="Total equity" value={r.equity.total} indent />
                  <TotalRow label="Total liabilities and equity" value={r.totalLiabilitiesAndEquity} tone="grand" />
                </tbody>
              </StatementTable>
            </div>
          </>
        );
      }}
    </ReportFrame>
  );
}

/** Cash flow statement (indirect method) with the backend's check against the actual change in cash. */
export function CashFlowView({ applied, enabled, showCodes, organisation, title }: ViewProps) {
  const q = useCashFlow({ from: applied.from, to: applied.to }, enabled);
  return (
    <ReportFrame query={q} enabled={enabled}>
      {(r) => {
        const href = (id: string) => ledgerHref(id, { from: r.from, to: r.to });
        return (
          <>
            <ReportHeading organisation={organisation} title={title} subtitle={range(r.from, r.to)} />
            <div className="px-5 pt-4">
              {r.reconciled ? (
                <InlineAlert tone="success" title="Reconciled">
                  The net change in cash matches the actual movement in your cash and bank accounts for this period.
                </InlineAlert>
              ) : (
                <InlineAlert tone="warning" title="Not reconciled">
                  The net change in cash (<Money value={r.netChangeInCash} />) does not match the actual movement in cash and bank accounts (from <Money value={r.openingCash} /> to{' '}
                  <Money value={r.closingCash} />). Some postings may be classified in a way this statement does not cover.
                </InlineAlert>
              )}
            </div>
            <div className="mt-4">
              <StatementTable caption={`${title}, ${range(r.from, r.to)}`}>
                <tbody>
                  <GroupHeadingRow label="Operating activities" level={0} />
                  <TotalRow label="Net profit" value={r.operating.netProfit} indent />
                </tbody>
                {r.operating.adjustments.map((s) => (
                  <SectionRows key={s.key} section={s} ledgerHref={href} showCodes={showCodes} totalLabel="Total adjustment" />
                ))}
                <tbody>
                  <TotalRow label="Net cash from operating activities" value={r.operating.total} tone="result" />
                  <GroupHeadingRow label="Investing activities" level={0} />
                </tbody>
                {r.investing.sections.map((s) => (
                  <SectionRows key={s.key} section={s} ledgerHref={href} showCodes={showCodes} totalLabel="Total" />
                ))}
                <tbody>
                  <TotalRow label="Net cash from investing activities" value={r.investing.total} tone="result" />
                  <GroupHeadingRow label="Financing activities" level={0} />
                </tbody>
                {r.financing.sections.map((s) => (
                  <SectionRows key={s.key} section={s} ledgerHref={href} showCodes={showCodes} totalLabel="Total" />
                ))}
                <tbody>
                  <TotalRow label="Net cash from financing activities" value={r.financing.total} tone="result" />
                  <TotalRow label="Net change in cash" value={r.netChangeInCash} tone="grand" />
                  <TotalRow label="Opening cash and bank balance" hint={`at the start of ${formatDate(r.from)}`} value={r.openingCash} />
                  <TotalRow label="Closing cash and bank balance" hint={`at the end of ${formatDate(r.to)}`} value={r.closingCash} tone="result" />
                </tbody>
              </StatementTable>
            </div>
          </>
        );
      }}
    </ReportFrame>
  );
}
