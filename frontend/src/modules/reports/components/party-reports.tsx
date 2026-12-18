import { Link } from 'react-router';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { formatDate } from '@/utils/dates';
import { dec } from '@/utils/money';
import { useAgeing, usePartyBalances, usePartyRegister } from '../api';
import { ReportFrame } from './report-frame';
import { ReportHeading } from './statement';
import type { ViewProps } from './view-props';

const th = 'h-10 px-4 text-left text-xs font-semibold tracking-wide whitespace-nowrap text-muted-foreground uppercase';
const thNum = `${th} text-right`;
const num = 'px-4 py-2 text-right whitespace-nowrap tabular';
const nameCell = 'py-2 pr-4 pl-5 text-left font-normal';

type Side = 'customer' | 'vendor';
const SIDE = {
  customer: { party: 'Customer', parties: 'customers', base: '/customers', doc: 'Invoice', docBase: '/sales/invoices', ledger: 'receivables' },
  vendor: { party: 'Vendor', parties: 'vendors', base: '/vendors', doc: 'Bill', docBase: '/purchases/bills', ledger: 'payables' },
} as const;

function EmptyRow({ cols, children }: { cols: number; children: string }) {
  return (
    <tr>
      <td colSpan={cols} className="px-5 py-8 text-center text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}

/** Receivables or payables ageing: by party and by document, plus the backend's reconciliation to the ledger. */
export function AgeingView({ side, applied, enabled, organisation, title }: ViewProps & { side: Side }) {
  const s = SIDE[side];
  const q = useAgeing(side === 'customer' ? 'receivables' : 'payables', { asOf: applied.asOf, intervalDays: applied.intervalDays, intervals: applied.intervals }, enabled);
  return (
    <ReportFrame query={q} enabled={enabled}>
      {(r) => {
        const subtitle = `As of ${formatDate(r.asOf)}`;
        const bucketLabel = (key: string) => r.buckets.find((b) => b.key === key)?.label ?? key;
        const diff = dec(r.reconciliation.difference);
        return (
          <>
            <ReportHeading organisation={organisation} title={title} subtitle={subtitle} />
            <Tabs defaultValue="parties" className="px-5 pt-3 pb-1">
              <TabsList label={`${title} views`} className="print-hidden">
                <TabsTrigger value="parties">By {s.party.toLowerCase()}</TabsTrigger>
                <TabsTrigger value="documents">By {s.doc.toLowerCase()} ({r.documents.length})</TabsTrigger>
                <TabsTrigger value="reconciliation">Reconciliation</TabsTrigger>
              </TabsList>
              <TabsContent value="parties" className="-mx-5">
                <div className="w-full overflow-x-auto scrollbar-thin">
                  <table className="w-full border-collapse text-sm">
                    <caption className="sr-only">{`${title} by ${s.party.toLowerCase()}, ${subtitle}`}</caption>
                    <thead className="bg-surface-muted">
                      <tr className="border-b border-border">
                        <th scope="col" className={`${th} pl-5`}>{s.party}</th>
                        {r.buckets.map((b) => (
                          <th key={b.key} scope="col" className={thNum}>{b.label}</th>
                        ))}
                        <th scope="col" className={`${thNum} pr-5`}>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.parties.map((p) => (
                        <tr key={p.partyId} className="border-b border-border/60 hover:bg-surface-muted">
                          <th scope="row" className={nameCell}>
                            <Link to={`${s.base}/${p.partyId}`} className="text-accent hover:underline">{p.name}</Link>
                          </th>
                          {r.buckets.map((b) => (
                            <td key={b.key} className={num}><Money value={p.buckets[b.key]} /></td>
                          ))}
                          <td className={`${num} pr-5 font-medium`}><Money value={p.total} /></td>
                        </tr>
                      ))}
                      {r.parties.length === 0 && <EmptyRow cols={r.buckets.length + 2}>{`Nothing outstanding from ${s.parties} on this date.`}</EmptyRow>}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-border-strong bg-surface-hover font-semibold">
                        <th scope="row" className="px-5 py-2.5 text-left">Total</th>
                        {r.buckets.map((b) => (
                          <td key={b.key} className={num}><Money value={r.totals.buckets[b.key]} /></td>
                        ))}
                        <td className={`${num} pr-5`}><Money value={r.totals.total} /></td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </TabsContent>
              <TabsContent value="documents" className="-mx-5">
                <div className="w-full overflow-x-auto scrollbar-thin">
                  <table className="w-full border-collapse text-sm">
                    <caption className="sr-only">{`Outstanding ${s.doc.toLowerCase()}s, ${subtitle}`}</caption>
                    <thead className="bg-surface-muted">
                      <tr className="border-b border-border">
                        <th scope="col" className={`${th} pl-5`}>{s.doc}</th>
                        <th scope="col" className={th}>{s.party}</th>
                        <th scope="col" className={th}>Date</th>
                        <th scope="col" className={th}>Due date</th>
                        <th scope="col" className={thNum}>Days overdue</th>
                        <th scope="col" className={th}>Ageing</th>
                        <th scope="col" className={thNum}>Total</th>
                        <th scope="col" className={`${thNum} pr-5`}>Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.documents.map((d) => (
                        <tr key={d.id} className="border-b border-border/60 hover:bg-surface-muted">
                          <th scope="row" className={nameCell}>
                            <Link to={`${s.docBase}/${d.id}`} className="font-medium text-accent hover:underline">{d.number}</Link>
                          </th>
                          <td className="px-4 py-2">
                            <Link to={`${s.base}/${d.partyId}`} className="text-accent hover:underline">{d.partyName}</Link>
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">{formatDate(d.date)}</td>
                          <td className="px-4 py-2 whitespace-nowrap">{formatDate(d.dueDate)}</td>
                          <td className={num}>{d.daysOverdue > 0 ? d.daysOverdue : <span className="text-muted-foreground">Not due</span>}</td>
                          <td className="px-4 py-2 whitespace-nowrap">{bucketLabel(d.bucket)}</td>
                          <td className={num}><Money value={d.total} /></td>
                          <td className={`${num} pr-5 font-medium`}><Money value={d.balance} /></td>
                        </tr>
                      ))}
                      {r.documents.length === 0 && <EmptyRow cols={8}>{`No unpaid ${s.doc.toLowerCase()}s on this date.`}</EmptyRow>}
                    </tbody>
                  </table>
                </div>
              </TabsContent>
              <TabsContent value="reconciliation" className="pb-4 print:hidden">
                <Reconciliation r={r.reconciliation} ledger={s.ledger} diffZero={diff.isZero()} />
              </TabsContent>
            </Tabs>
            {/* The reconciliation is also printed under the summary. */}
            <div className="hidden px-5 pb-5 print:block">
              <Reconciliation r={r.reconciliation} ledger={s.ledger} diffZero={diff.isZero()} />
            </div>
          </>
        );
      }}
    </ReportFrame>
  );
}

function Reconciliation({ r, ledger, diffZero }: { r: { ledgerBalance: string; documentsOutstanding: string; difference: string; explanation: string }; ledger: string; diffZero: boolean }) {
  return (
    <div className="space-y-4">
      <InlineAlert tone={diffZero ? 'success' : 'info'} title={diffZero ? 'Open documents match the ledger' : 'Open documents differ from the ledger'}>
        {diffZero ? `The ${ledger} control account equals the open documents listed in this report.` : r.explanation}
      </InlineAlert>
      <DescriptionList
        columns={3}
        items={[
          { label: `Balance of the ${ledger} ledger`, value: <Money value={r.ledgerBalance} /> },
          { label: 'Open documents in this report', value: <Money value={r.documentsOutstanding} /> },
          { label: 'Difference', value: <Money value={r.difference} /> },
        ]}
      />
    </div>
  );
}

/** Customer or vendor balances from the ledger (negative = advance or credit). */
export function PartyBalancesView({ side, applied, enabled, organisation, title }: ViewProps & { side: Side }) {
  const s = SIDE[side];
  const q = usePartyBalances(side, applied.asOf, enabled);
  return (
    <ReportFrame query={q} enabled={enabled}>
      {(r) => {
        const subtitle = `As of ${formatDate(r.asOf)}`;
        return (
          <>
            <ReportHeading organisation={organisation} title={title} subtitle={subtitle}>
              <p className="mt-1 text-xs text-muted-foreground">
                {side === 'customer' ? 'A negative balance is an advance or unused credit the customer holds.' : 'A negative balance is an advance you have paid the vendor.'}
              </p>
            </ReportHeading>
            <div className="w-full overflow-x-auto scrollbar-thin">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">{`${title}, ${subtitle}`}</caption>
                <thead className="bg-surface-muted">
                  <tr className="border-b border-border">
                    <th scope="col" className={`${th} pl-5`}>{s.party}</th>
                    <th scope="col" className={`${thNum} pr-5`}>Balance</th>
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((x) => (
                    <tr key={x.partyId} className="border-b border-border/60 hover:bg-surface-muted">
                      <th scope="row" className={nameCell}>
                        <Link to={`${s.base}/${x.partyId}`} className="text-accent hover:underline">{x.name}</Link>
                      </th>
                      <td className={`${num} pr-5`}><Money value={x.balance} signed /></td>
                    </tr>
                  ))}
                  {r.rows.length === 0 && <EmptyRow cols={2}>{`No ${s.party.toLowerCase()} has a balance on this date.`}</EmptyRow>}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border-strong bg-surface-hover font-semibold">
                    <th scope="row" className="px-5 py-2.5 text-left">Total</th>
                    <td className={`${num} pr-5`}><Money value={r.total} /></td>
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

/** Sales by customer / purchases by vendor: approved documents per party in a period. */
export function PartyRegisterView({ side, applied, enabled, organisation, title }: ViewProps & { side: Side }) {
  const s = SIDE[side];
  const docs = side === 'customer' ? 'Invoices' : 'Bills';
  const q = usePartyRegister(side, { from: applied.from, to: applied.to }, enabled);
  return (
    <ReportFrame query={q} enabled={enabled}>
      {(r) => {
        const subtitle = `From ${formatDate(r.from)} to ${formatDate(r.to)}`;
        return (
          <>
            <ReportHeading organisation={organisation} title={title} subtitle={subtitle}>
              <p className="mt-1 text-xs text-muted-foreground">Approved {docs.toLowerCase()} dated in the period. Drafts and void documents are not included.</p>
            </ReportHeading>
            <div className="w-full overflow-x-auto scrollbar-thin">
              <table className="w-full border-collapse text-sm">
                <caption className="sr-only">{`${title}, ${subtitle}`}</caption>
                <thead className="bg-surface-muted">
                  <tr className="border-b border-border">
                    <th scope="col" className={`${th} pl-5`}>{s.party}</th>
                    <th scope="col" className={thNum}>{docs}</th>
                    <th scope="col" className={thNum}>Taxable value</th>
                    <th scope="col" className={thNum}>Tax</th>
                    <th scope="col" className={`${thNum} pr-5`}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {r.rows.map((x) => (
                    <tr key={x.partyId} className="border-b border-border/60 hover:bg-surface-muted">
                      <th scope="row" className={nameCell}>
                        <Link to={`${s.base}/${x.partyId}`} className="text-accent hover:underline">{x.name}</Link>
                      </th>
                      <td className={num}>{x.documents}</td>
                      <td className={num}><Money value={x.taxable} /></td>
                      <td className={num}><Money value={x.tax} /></td>
                      <td className={`${num} pr-5 font-medium`}><Money value={x.total} /></td>
                    </tr>
                  ))}
                  {r.rows.length === 0 && <EmptyRow cols={5}>{`No approved ${docs.toLowerCase()} in this period.`}</EmptyRow>}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border-strong bg-surface-hover font-semibold">
                    <th scope="row" className="px-5 py-2.5 text-left">Total</th>
                    <td className={num}>{r.totals.documents}</td>
                    <td className={num}><Money value={r.totals.taxable} /></td>
                    <td className={num}><Money value={r.totals.tax} /></td>
                    <td className={`${num} pr-5`}><Money value={r.totals.total} /></td>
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
