import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { CalendarIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { todayIso } from '@/utils/dates';
import { gstApi, keys, type FilingRecord, type ReturnPeriodRow } from '../api';
import { FilingBadge, NotFiledFromHereNote } from '../components/returns-shared';

/** Start year of the GST financial year (April–March) containing a date. */
function gstFyOf(date: string): number {
  const y = Number(date.slice(0, 4));
  return Number(date.slice(5, 7)) >= 4 ? y : y - 1;
}

const PERIOD_STATUS: Record<ReturnPeriodRow['status'], string> = { upcoming: 'Upcoming', current: 'In progress', ended: 'Ended' };

function FilingCell({ filing }: { filing: FilingRecord | null }) {
  return (
    <div className="flex flex-col items-start gap-1">
      <FilingBadge filing={filing} />
      {filing?.arn && <span className="font-mono text-xs text-muted-foreground">ARN {filing.arn}</span>}
    </div>
  );
}

/** GST return periods of a financial year: GSTR-1 and GSTR-3B prepared from the books, with the filings the user recorded. */
export default function ReturnsPage() {
  const { can } = useSession();
  const lp = useListParams(['fy']);
  const currentFy = gstFyOf(todayIso());
  const fyParam = Number(lp.filters.fy);
  const fy = Number.isInteger(fyParam) && fyParam >= 2017 && fyParam <= currentFy + 1 ? fyParam : currentFy;
  const years = Array.from({ length: Math.min(6, currentFy - 2017 + 1) }, (_, i) => currentFy - i);
  const q = useQuery({ queryKey: keys.overview(fy), queryFn: ({ signal }) => gstApi.returnsOverview(fy, signal), placeholderData: keepPreviousData });
  const o = q.data;
  const periodLink = (kind: 'gstr1' | 'gstr3b', p: ReturnPeriodRow) => `/gst/returns/${kind}?${new URLSearchParams({ from: p.from, to: p.to }).toString()}`;

  return (
    <PageContainer>
      <PageHeader
        title="GST returns"
        description="GSTR-1 and GSTR-3B prepared from approved documents, and the filings you record."
        breadcrumbs={[{ label: 'GST & Tax', to: '/gst' }, { label: 'GST returns' }]}
        actions={
          <Button variant="outline" asChild>
            <Link to="/gst/e-invoices">e-Invoices</Link>
          </Button>
        }
      />

      <NotFiledFromHereNote id="gst-returns-note" />

      <Card className="mb-6">
        <CardBody className="flex flex-wrap items-end gap-4 pt-5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="gst-fy">Financial year</Label>
            <NativeSelect id="gst-fy" className="w-56" value={String(fy)} onChange={(e) => { lp.update({ fy: e.target.value }); }}>
              {years.map((y) => <option key={y} value={y}>{`${String(y)}-${String((y + 1) % 100).padStart(2, '0')} (April–March)`}</option>)}
            </NativeSelect>
          </div>
          {o && (
            <p className="text-sm text-muted-foreground">
              {o.frequency === 'quarterly' ? 'Quarterly returns (QRMP scheme).' : 'Monthly returns.'}{' '}
              {can('settings', 'view') ? (
                <>
                  Change the filing frequency in{' '}
                  <Link to="/settings/organisation" className="font-medium text-accent underline underline-offset-2 hover:decoration-2">Settings → Organisation</Link>.
                </>
              ) : (
                'The filing frequency is set in Settings → Organisation.'
              )}
            </p>
          )}
        </CardBody>
      </Card>

      {q.error ? (
        <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
      ) : !o ? (
        <Card className="space-y-3 p-5"><Skeleton className="h-10 w-full" /><Skeleton className="h-64 w-full" /></Card>
      ) : (
        <div className="space-y-6" aria-busy={q.isFetching || undefined}>
          {!o.registration.gstRegistered && (
            <InlineAlert tone="warning" title="Not registered under GST">
              GST returns are filed only by registered businesses. Turn on GST registration in Settings → Organisation to prepare returns from your books.
            </InlineAlert>
          )}
          {o.registration.gstRegistered && o.registration.compositionScheme && (
            <InlineAlert tone="warning" title="Composition scheme">Composition taxpayers file CMP-08 and GSTR-4, not GSTR-1 and GSTR-3B. The figures below are for reference only.</InlineAlert>
          )}
          <Card>
            <CardHeader title={`Return periods, FY ${o.financialYear.label}`} description="Open a return to see its sections, warnings and downloads, or to record it as filed." />
            <Table caption={`GST return periods, financial year ${o.financialYear.label}`}>
              <THead>
                <TR>
                  <TH>Period</TH>
                  <TH>Period status</TH>
                  <TH>GSTR-1</TH>
                  <TH>GSTR-3B</TH>
                  <TH><span className="sr-only">Open</span></TH>
                </TR>
              </THead>
              <TBody>
                {o.periods.map((p) => (
                  <TR key={`${p.from}-${p.to}`}>
                    <TH scope="row" className="h-auto py-3 text-sm font-medium tracking-normal text-foreground normal-case">
                      {p.label}
                      {p.kind === 'quarter' && o.frequency === 'monthly' && <span className="ml-2 text-xs text-muted-foreground">(quarterly filing)</span>}
                      {p.kind === 'month' && o.frequency === 'quarterly' && <span className="ml-2 text-xs text-muted-foreground">(monthly filing)</span>}
                    </TH>
                    <TD><Badge tone={p.status === 'current' ? 'info' : 'neutral'}><CalendarIcon aria-hidden="true" />{PERIOD_STATUS[p.status]}</Badge></TD>
                    <TD><FilingCell filing={p.gstr1} /></TD>
                    <TD><FilingCell filing={p.gstr3b} /></TD>
                    <TD>
                      {p.status === 'upcoming' ? (
                        <span className="text-xs text-muted-foreground">Not started</span>
                      ) : (
                        <div className="flex flex-wrap justify-end gap-x-4 gap-y-1 text-sm">
                          <Link to={periodLink('gstr1', p)} className="font-medium text-accent hover:underline">
                            GSTR-1<span className="sr-only"> for {p.label}</span>
                          </Link>
                          <Link to={periodLink('gstr3b', p)} className="font-medium text-accent hover:underline">
                            GSTR-3B<span className="sr-only"> for {p.label}</span>
                          </Link>
                        </div>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <CardBody className="pt-4">
              <p className="text-xs text-muted-foreground">{o.note}</p>
            </CardBody>
          </Card>
        </div>
      )}
    </PageContainer>
  );
}
