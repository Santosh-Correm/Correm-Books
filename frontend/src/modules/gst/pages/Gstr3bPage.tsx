import { useQuery } from '@tanstack/react-query';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { DownloadIcon, ErrorIcon, SuccessIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { dec, sumAmounts } from '@/utils/money';
import { componentLabel, gstApi, gstFiles, keys } from '../api';
import { FilingCard, fyOf, MissingPeriod, SectionTable, usePeriodParams } from '../components/return-page-parts';
import { NotFiledFromHereNote, ReturnWarnings, useStateLabel } from '../components/returns-shared';

const notModelled = <span className="text-xs text-muted-foreground"> (not recorded in CORREM BOOKS)</span>;

/** GSTR-3B for one period: outward and inward supplies, input tax credit, tax payable (informational) and the reconciliation with the GST ledger. */
export default function Gstr3bPage() {
  const { can } = useSession();
  const period = usePeriodParams();
  const stateLabel = useStateLabel();
  const q = useQuery({
    queryKey: keys.gstr3b(period?.from ?? '', period?.to ?? ''),
    queryFn: ({ signal }) => gstApi.gstr3b(period?.from ?? '', period?.to ?? '', signal),
    enabled: period !== null,
  });
  const r = q.data;
  const crumbs = [{ label: 'GST & Tax', to: '/gst' }, { label: 'GST returns', to: period ? `/gst/returns?fy=${String(fyOf(period.from))}` : '/gst/returns' }, { label: 'GSTR-3B' }];

  if (!period) {
    return (
      <PageContainer>
        <PageHeader title="GSTR-3B" breadcrumbs={crumbs} />
        <MissingPeriod title="GSTR-3B" />
      </PageContainer>
    );
  }

  const netPayable = r ? sumAmounts(r.taxPayable.map((t) => t.netAfterCredit)) : '0';
  const rcm = r ? sumAmounts(r.taxPayable.map((t) => t.payableReverseCharge)) : '0';

  return (
    <PageContainer>
      <PageHeader
        title={r ? `GSTR-3B · ${r.period.label}` : 'GSTR-3B'}
        description="Summary return prepared from approved invoices, credit notes, bills, vendor credits and expenses dated in the period."
        breadcrumbs={crumbs}
        actions={
          can('gst', 'export') && (
            <Button variant="outline" asChild icon={<DownloadIcon />}>
              <a href={gstFiles.gstr3bCsv(period.from, period.to)} download>Download CSV</a>
            </Button>
          )
        }
      />
      <NotFiledFromHereNote id="gstr3b-note">The tax payable shown is for information: the GST portal applies the order of set-off and takes the payment.</NotFiledFromHereNote>

      {q.error ? (
        <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
      ) : !r ? (
        <Card className="space-y-3 p-5"><Skeleton className="h-20 w-full" /><Skeleton className="h-64 w-full" /></Card>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <ReturnWarnings warnings={r.warnings} />
              <div className="grid gap-4 sm:grid-cols-3">
                <StatTile label="Net ITC available" value={<Money value={sumAmounts([r.itc.net.igst, r.itc.net.cgst, r.itc.net.sgst, r.itc.net.cess])} />} hint="Table 4(C)" />
                <StatTile label="Tax after credit" value={<Money value={netPayable} signed />} hint={dec(netPayable).isNegative() ? 'Credit is more than the tax (informational)' : 'Output tax less ITC (informational)'} />
                <StatTile label="Reverse charge (cash)" value={<Money value={rcm} />} empty={dec(rcm).isZero()} hint="Paid in cash, not from credit" />
              </div>
              <p className="text-xs text-muted-foreground">
                GSTIN {r.gstin ?? 'not set'} · {r.legalName} · return period {r.period.fp} · prepared {formatDate(r.preparedAt.slice(0, 10))}
              </p>
            </div>
            <FilingCard returnType="gstr3b" period={r.period} filing={r.filing} />
          </div>

          <Card>
            <CardHeader title="3.1 — Outward supplies and inward supplies liable to reverse charge" description="Invoices less credit notes; (d) is from bills and vendor credits under reverse charge." />
            <SectionTable
              caption="Table 3.1, outward and reverse-charge supplies"
              rows={r.outward}
              rowKey={(x) => x.key}
              empty="No supplies."
              columns={[
                { header: 'Nature of supplies', cell: (x) => x.label },
                { header: 'Taxable value', numeric: true, cell: (x) => <Money value={x.taxable} /> },
                { header: 'IGST', numeric: true, cell: (x) => <Money value={x.igst} /> },
                { header: 'CGST', numeric: true, cell: (x) => <Money value={x.cgst} /> },
                { header: 'SGST', numeric: true, cell: (x) => <Money value={x.sgst} /> },
                { header: 'Cess', numeric: true, cell: (x) => <Money value={x.cess} /> },
              ]}
            />
          </Card>

          <Card>
            <CardHeader title="3.2 — Inter-state supplies to unregistered and composition persons" description="Included in 3.1 (a), by place of supply." />
            {(['unregistered', 'composition'] as const).map((part) => (
              <div key={part} className="border-t border-border first:border-t-0">
                <h3 className="px-5 pt-4 text-sm font-semibold text-foreground">{part === 'unregistered' ? 'Unregistered persons' : 'Composition taxable persons'}</h3>
                <SectionTable
                  caption={`Table 3.2, ${part === 'unregistered' ? 'unregistered persons' : 'composition taxable persons'}`}
                  rows={r.interState[part]}
                  rowKey={(x) => x.placeOfSupply}
                  empty="None in this period."
                  columns={[
                    { header: 'Place of supply', cell: (x) => stateLabel(x.placeOfSupply) },
                    { header: 'Taxable value', numeric: true, cell: (x) => <Money value={x.taxable} /> },
                    { header: 'IGST', numeric: true, cell: (x) => <Money value={x.igst} /> },
                  ]}
                />
              </div>
            ))}
          </Card>

          <Card>
            <CardHeader
              title="4 — Eligible input tax credit"
              description={r.itcClaimable ? 'From approved bills and expenses, less vendor credits. Reversals and ineligible credit are not recorded in CORREM BOOKS: enter them on the portal if they apply.' : 'Nil: the organisation is not registered under the regular GST scheme, so tax on purchases is part of the cost.'}
            />
            <SectionTable
              caption="Table 4, input tax credit"
              rows={[...r.itc.available.map((x) => ({ ...x, group: '(A) ITC available' })), ...r.itc.reversed.map((x) => ({ ...x, group: '(B) ITC reversed' })), ...r.itc.ineligible.map((x) => ({ ...x, group: '(D) Other details' }))]}
              rowKey={(x) => x.key}
              empty="No input tax credit."
              columns={[
                { header: 'Details', cell: (x) => <>{x.group} {x.label}{!x.modelled && notModelled}</> },
                { header: 'IGST', numeric: true, cell: (x) => <Money value={x.igst} /> },
                { header: 'CGST', numeric: true, cell: (x) => <Money value={x.cgst} /> },
                { header: 'SGST', numeric: true, cell: (x) => <Money value={x.sgst} /> },
                { header: 'Cess', numeric: true, cell: (x) => <Money value={x.cess} /> },
              ]}
              footer={['(C) Net ITC available (A) − (B)', <Money key="i" value={r.itc.net.igst} />, <Money key="c" value={r.itc.net.cgst} />, <Money key="s" value={r.itc.net.sgst} />, <Money key="x" value={r.itc.net.cess} />]}
            />
          </Card>

          <Card>
            <CardHeader title="5 — Exempt, nil rated and non-GST inward supplies" description="From bills, vendor credits and expenses: composition suppliers and exempt or nil-rated lines in (a); non-GST lines in (b)." />
            <SectionTable
              caption="Table 5, exempt, nil rated and non-GST inward supplies"
              rows={r.exemptInward}
              rowKey={(x) => x.key}
              empty="None."
              columns={[
                { header: 'Nature of supplies', cell: (x) => x.label },
                { header: 'Inter-state', numeric: true, cell: (x) => <Money value={x.interState} /> },
                { header: 'Intra-state', numeric: true, cell: (x) => <Money value={x.intraState} /> },
              ]}
            />
          </Card>

          <Card>
            <CardHeader title="Tax payable (for information)" description="Output tax on 3.1 (a) and (b) less net ITC, head by head, before the portal's cross-utilisation rules. Reverse-charge tax is paid in cash." />
            <SectionTable
              caption="Tax payable by head, for information"
              rows={r.taxPayable}
              rowKey={(x) => x.head}
              empty="None."
              columns={[
                { header: 'Tax', cell: (x) => componentLabel(x.head) },
                { header: 'Tax on outward supplies', numeric: true, cell: (x) => <Money value={x.payableOtherThanReverseCharge} /> },
                { header: 'Net ITC', numeric: true, cell: (x) => <Money value={x.inputTaxCredit} /> },
                { header: 'After credit', numeric: true, cell: (x) => <Money value={x.netAfterCredit} signed /> },
                { header: 'Reverse charge (cash)', numeric: true, cell: (x) => <Money value={x.payableReverseCharge} /> },
              ]}
            />
          </Card>

          <Card>
            <CardHeader
              title="Reconciliation with the GST ledger"
              description="The return figures compared with the movements on the Output GST, Input GST and reverse-charge accounts for the same dates."
              action={
                r.reconciled ? (
                  <Badge tone="success"><SuccessIcon aria-hidden="true" />Matches the ledger</Badge>
                ) : (
                  <Badge tone="danger"><ErrorIcon aria-hidden="true" />Differences found</Badge>
                )
              }
            />
            {!r.reconciled && (
              <CardBody className="pt-0">
                <InlineAlert tone="warning">Review the rows marked “Differs” before filing: manual journals on GST accounts and documents posted before a change of GST settings are common causes.</InlineAlert>
              </CardBody>
            )}
            <SectionTable
              caption="Return figures against GST ledger movements"
              rows={r.reconciliation}
              rowKey={(x) => x.key}
              empty="No GST accounts."
              columns={[
                { header: 'Account', cell: (x) => x.label },
                { header: 'Return', numeric: true, cell: (x) => <Money value={x.fromReturn} /> },
                { header: 'Ledger', numeric: true, cell: (x) => <Money value={x.fromLedger} /> },
                { header: 'Difference', numeric: true, cell: (x) => <Money value={x.difference} signed /> },
                { header: 'Result', cell: (x) => (x.matches ? <Badge tone="success"><SuccessIcon aria-hidden="true" />Matches</Badge> : <Badge tone="danger"><ErrorIcon aria-hidden="true" />Differs</Badge>) },
              ]}
            />
          </Card>

          <Card>
            <CardBody className="pt-4">
              <p className="text-xs text-muted-foreground">{r.note}</p>
            </CardBody>
          </Card>
        </div>
      )}
    </PageContainer>
  );
}
