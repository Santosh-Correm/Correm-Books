import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { endOfMonth, endOfQuarter, startOfMonth, startOfQuarter, subMonths, subQuarters } from 'date-fns';
import { Link } from 'react-router';
import { api, unwrap } from '@/api/client';
import { useSession } from '@/app/providers/session';
import { LedgerAmount, Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { DownloadIcon, GstIcon, PrintIcon, WarningIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { financialYear, formatDate, toIsoDate, todayIso } from '@/utils/dates';
import { dec, sumAmounts } from '@/utils/money';
import { componentLabel, gstApi, gstSummaryCsvUrl, keys } from '../api';
import { GstinChecker } from '../components/GstinChecker';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Financial-year start month, read only when the role may see settings (April otherwise, India's default). */
function useFyStartMonth(): number {
  const { can } = useSession();
  const org = useQuery({
    queryKey: ['settings', 'organisation'],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/settings/organisation', { signal })),
    staleTime: 5 * 60_000,
    enabled: can('settings', 'view'),
  });
  return org.data?.fiscalYearStartMonth ?? 4;
}

function presets(now: Date, fyStart: number) {
  const today = toIsoDate(now);
  const fy = financialYear(now, fyStart);
  const lastFy = financialYear(new Date(Number(fy.from.slice(0, 4)) - 1, fyStart - 1, 15), fyStart);
  const lastMonth = subMonths(now, 1);
  const lastQuarter = subQuarters(now, 1);
  return [
    { value: 'this-month', label: 'This month', from: toIsoDate(startOfMonth(now)), to: today },
    { value: 'last-month', label: 'Last month', from: toIsoDate(startOfMonth(lastMonth)), to: toIsoDate(endOfMonth(lastMonth)) },
    { value: 'this-quarter', label: 'This quarter', from: toIsoDate(startOfQuarter(now)), to: today },
    { value: 'last-quarter', label: 'Last quarter', from: toIsoDate(startOfQuarter(lastQuarter)), to: toIsoDate(endOfQuarter(lastQuarter)) },
    { value: 'this-fy', label: `This financial year (${fy.label})`, from: fy.from, to: today },
    { value: 'last-fy', label: `Last financial year (${lastFy.label})`, from: lastFy.from, to: lastFy.to },
  ];
}

/** GST summary from the books (GET /reports/gst-summary), the GSTIN checker, and an honest note on filing. */
export default function GstSummaryPage() {
  const { can } = useSession();
  const fyStart = useFyStartMonth();
  const now = new Date();
  const options = presets(now, fyStart);
  const fy = financialYear(now, fyStart);
  const lp = useListParams(['from', 'to']);
  const from = lp.filters.from && ISO.test(lp.filters.from) ? lp.filters.from : fy.from;
  const to = lp.filters.to && ISO.test(lp.filters.to) ? lp.filters.to : todayIso(now);
  const valid = from <= to;
  const preset = options.find((p) => p.from === from && p.to === to)?.value ?? 'custom';
  const q = useQuery({ queryKey: keys.gstSummary(from, to), queryFn: ({ signal }) => gstApi.gstSummary(from, to, signal), enabled: valid, placeholderData: keepPreviousData });
  const s = q.data;
  const total = (k: 'outputTax' | 'reverseChargeTax' | 'inputTaxCredit' | 'netPayable') => sumAmounts((s?.byComponent ?? []).map((c) => c[k]));
  const net = total('netPayable');

  return (
    <PageContainer>
      <PageHeader
        title="GST summary"
        description="Output tax, reverse-charge tax and input tax credit from your books, by component."
        breadcrumbs={[{ label: 'GST & Tax' }, { label: 'GST summary' }]}
        actions={
          <>
            <Button variant="outline" icon={<PrintIcon />} disabled={!s} onClick={() => { window.print(); }}>
              Print
            </Button>
            {can('gst', 'export') && valid && (
              <Button variant="outline" asChild icon={<DownloadIcon />}>
                <a href={gstSummaryCsvUrl(from, to)} download>
                  Download CSV
                </a>
              </Button>
            )}
          </>
        }
      />

      <div role="note" aria-labelledby="gst-filing-note" className="mb-6 flex gap-3 rounded-lg border border-warning/40 bg-warning-soft px-5 py-4 text-sm">
        <WarningIcon className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
        <div className="text-foreground-secondary">
          <p id="gst-filing-note" className="font-semibold text-foreground">GST returns are not filed from CORREM BOOKS</p>
          <p className="mt-1">
            These figures are computed from your books only, and nothing here is sent to or verified by the GST Network. GSTR-1 and GSTR-3B are prepared under{' '}
            <Link to="/gst/returns" className="font-medium text-accent underline underline-offset-2 hover:decoration-2">GST returns</Link> for you to file on the GST portal
            (or through your tax practitioner); e-invoice JSON is prepared under{' '}
            <Link to="/gst/e-invoices" className="font-medium text-accent underline underline-offset-2 hover:decoration-2">e-Invoices</Link> for you to upload on the IRP. e-Way
            bills are not available.
          </p>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="min-w-0 space-y-6 xl:col-span-2">
          <Card className="print-hidden">
            <CardBody className="flex flex-wrap items-end gap-4 pt-5">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="gst-period">Period</Label>
                <NativeSelect
                  id="gst-period"
                  className="w-80"
                  value={preset}
                  onChange={(e) => {
                    const p = options.find((o) => o.value === e.target.value);
                    if (p) lp.update({ from: p.from, to: p.to });
                  }}
                >
                  {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  <option value="custom" disabled={preset !== 'custom'}>Custom dates</option>
                </NativeSelect>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="gst-from">From</Label>
                <Input id="gst-from" type="date" value={from} max={to} className="w-40" aria-invalid={!valid || undefined} aria-describedby={valid ? undefined : 'gst-period-error'} onChange={(e) => { lp.update({ from: e.target.value || undefined }); }} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="gst-to">To</Label>
                <Input id="gst-to" type="date" value={to} min={from} className="w-40" aria-invalid={!valid || undefined} aria-describedby={valid ? undefined : 'gst-period-error'} onChange={(e) => { lp.update({ to: e.target.value || undefined }); }} />
              </div>
              {!valid && <p id="gst-period-error" className="w-full text-sm text-danger">The start date must be on or before the end date.</p>}
            </CardBody>
          </Card>

          {!valid ? null : q.error ? (
            <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
          ) : !s ? (
            <Card className="space-y-3 p-5"><Skeleton className="h-20 w-full" /><Skeleton className="h-40 w-full" /></Card>
          ) : (
            <div className="space-y-6" aria-busy={q.isFetching || undefined}>
              {q.isPlaceholderData && <p role="status" className="text-xs text-muted-foreground">Updating…</p>}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatTile label="Output tax" value={<Money value={total('outputTax')} />} empty={dec(total('outputTax')).isZero()} hint="Tax on your sales" />
                <StatTile label="Reverse charge" value={<Money value={total('reverseChargeTax')} />} empty={dec(total('reverseChargeTax')).isZero()} hint="Tax you pay on purchases under RCM" />
                <StatTile label="Input tax credit" value={<Money value={total('inputTaxCredit')} />} empty={dec(total('inputTaxCredit')).isZero()} hint="Tax on your purchases, as booked" />
                <StatTile
                  label="Net payable"
                  value={<Money value={net} signed />}
                  empty={dec(net).isZero()}
                  hint={dec(net).isNegative() ? 'Input tax credit is more than the tax payable' : 'Output + reverse charge − input tax credit'}
                />
              </div>

              {s.byComponent.every((c) => dec(c.outputTax).isZero() && dec(c.inputTaxCredit).isZero() && dec(c.reverseChargeTax).isZero()) && (
                <InlineAlert tone="info" title="No GST in this period">Nothing was posted to the GST tax accounts between these dates.</InlineAlert>
              )}

              <Card>
                <CardHeader title={`${formatDate(s.from)} to ${formatDate(s.to)}`} description="By GST component. Totals add up the component rows from the server." />
                <Table caption={`GST summary by component, ${formatDate(s.from)} to ${formatDate(s.to)}`}>
                  <THead>
                    <TR>
                      <TH>Component</TH>
                      <TH numeric>Output tax</TH>
                      <TH numeric>Reverse charge</TH>
                      <TH numeric>Input tax credit</TH>
                      <TH numeric>Net payable</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {s.byComponent.map((c) => (
                      <TR key={c.component}>
                        <TH scope="row" className="h-auto py-3 text-sm font-medium tracking-normal text-foreground normal-case">{componentLabel(c.component)}</TH>
                        <TD numeric><Money value={c.outputTax} /></TD>
                        <TD numeric><Money value={c.reverseChargeTax} /></TD>
                        <TD numeric><Money value={c.inputTaxCredit} /></TD>
                        <TD numeric><Money value={c.netPayable} signed /></TD>
                      </TR>
                    ))}
                  </TBody>
                  <TFoot>
                    <TR>
                      <TD>Total</TD>
                      <TD numeric><Money value={total('outputTax')} /></TD>
                      <TD numeric><Money value={total('reverseChargeTax')} /></TD>
                      <TD numeric><Money value={total('inputTaxCredit')} /></TD>
                      <TD numeric><Money value={net} signed /></TD>
                    </TR>
                  </TFoot>
                </Table>
                <CardBody className="pt-4">
                  <p className="text-xs text-muted-foreground">{s.note}</p>
                </CardBody>
              </Card>

              {s.otherTaggedLines.length > 0 && (
                <Card>
                  <CardHeader
                    title="Other GST-tagged postings"
                    description="Lines tagged with a GST component on accounts other than the GST tax accounts (for example in manual journals). They are not included in the figures above; review them with your accountant."
                  />
                  <Table caption="Other GST-tagged postings">
                    <THead>
                      <TR>
                        <TH>Account</TH>
                        <TH>Component</TH>
                        <TH numeric>Debit</TH>
                        <TH numeric>Credit</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {s.otherTaggedLines.map((l, i) => (
                        <TR key={`${l.account}-${l.component}-${String(i)}`}>
                          <TD>{l.account}</TD>
                          <TD>{componentLabel(l.component)}</TD>
                          <TD numeric><LedgerAmount value={l.debit} /></TD>
                          <TD numeric><LedgerAmount value={l.credit} /></TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </Card>
              )}
            </div>
          )}
        </div>

        <div className="space-y-6 print-hidden">
          <GstinChecker />
          <Card>
            <CardHeader title="Tax rates" description="GST rates and non-taxable categories used on documents." />
            <CardBody>
              <Button variant="secondary" asChild icon={<GstIcon />}>
                <Link to="/gst/tax-rates">Manage tax rates</Link>
              </Button>
            </CardBody>
          </Card>
        </div>
      </div>
    </PageContainer>
  );
}
