import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { LedgerAmount, Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { formatDate } from '@/utils/dates';
import { useGstSummary } from '../api';
import { ReportFrame } from './report-frame';
import { ReportHeading } from './statement';
import type { ViewProps } from './view-props';

const th = 'h-10 px-4 text-left text-xs font-semibold tracking-wide whitespace-nowrap text-muted-foreground uppercase';
const thNum = `${th} text-right`;
const num = 'px-4 py-2 text-right whitespace-nowrap tabular';
const COMPONENT: Record<string, string> = { cgst: 'CGST', sgst: 'SGST / UTGST', igst: 'IGST', cess: 'Cess' };

/** GST position from the books per component. It is not a GST return and says so. */
export function GstSummaryView({ applied, enabled, organisation, title }: ViewProps) {
  const { can } = useSession();
  const q = useGstSummary({ from: applied.from, to: applied.to }, enabled);
  return (
    <ReportFrame query={q} enabled={enabled}>
      {(r) => {
        const subtitle = `From ${formatDate(r.from)} to ${formatDate(r.to)}`;
        return (
          <>
            <ReportHeading organisation={organisation} title={title} subtitle={subtitle} />
            <div className="px-5 pt-4">
              <InlineAlert tone="warning" title="Not a GST return">
                {r.note}
                {can('gst', 'view') && (
                  <>
                    {' '}
                    <Link to="/gst" className="font-medium underline print-hidden">Open GST &amp; Tax</Link>
                  </>
                )}
              </InlineAlert>
            </div>
            <div className="mt-4 w-full overflow-x-auto scrollbar-thin">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">{`${title} by tax component, ${subtitle}`}</caption>
                <thead className="bg-surface-muted">
                  <tr className="border-b border-border">
                    <th scope="col" className={`${th} pl-5`}>Component</th>
                    <th scope="col" className={thNum}>Output tax</th>
                    <th scope="col" className={thNum}>Reverse charge</th>
                    <th scope="col" className={thNum}>Input tax credit</th>
                    <th scope="col" className={`${thNum} pr-5`}>Net payable</th>
                  </tr>
                </thead>
                <tbody>
                  {r.byComponent.map((c) => (
                    <tr key={c.component} className="border-b border-border/60">
                      <th scope="row" className="py-2 pr-4 pl-5 text-left font-medium">{COMPONENT[c.component] ?? c.component.toUpperCase()}</th>
                      <td className={num}><Money value={c.outputTax} /></td>
                      <td className={num}><Money value={c.reverseChargeTax} /></td>
                      <td className={num}><Money value={c.inputTaxCredit} /></td>
                      <td className={`${num} pr-5 font-semibold`}><Money value={c.netPayable} signed /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="px-5 pt-3 text-xs text-muted-foreground">
              Net payable = output tax + reverse-charge tax − input tax credit, per component, as computed by the books. A negative figure is excess input tax credit.
            </p>
            {r.otherTaggedLines.length > 0 && (
              <div className="mt-5 border-t border-border">
                <p className="px-5 pt-4 pb-2 text-sm font-semibold text-foreground">Other tax-tagged postings</p>
                <p className="px-5 pb-3 text-xs text-muted-foreground">Postings tagged with a GST component on accounts that are not the standard output, input or reverse-charge accounts. Review them.</p>
                <div className="w-full overflow-x-auto scrollbar-thin">
                  <table className="w-full border-collapse text-sm">
                    <caption className="sr-only">Other tax-tagged postings</caption>
                    <thead className="bg-surface-muted">
                      <tr className="border-b border-border">
                        <th scope="col" className={`${th} pl-5`}>Account</th>
                        <th scope="col" className={th}>Component</th>
                        <th scope="col" className={thNum}>Debit</th>
                        <th scope="col" className={`${thNum} pr-5`}>Credit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.otherTaggedLines.map((l, i) => (
                        <tr key={`${l.account}-${l.component}-${String(i)}`} className="border-b border-border/60">
                          <th scope="row" className="py-2 pr-4 pl-5 text-left font-normal">{l.account}</th>
                          <td className="px-4 py-2">{COMPONENT[l.component] ?? l.component.toUpperCase()}</td>
                          <td className={num}><LedgerAmount value={l.debit} /></td>
                          <td className={`${num} pr-5`}><LedgerAmount value={l.credit} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <div className="h-5" />
          </>
        );
      }}
    </ReportFrame>
  );
}
