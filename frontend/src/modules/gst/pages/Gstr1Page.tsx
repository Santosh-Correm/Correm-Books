import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { ErrorState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DownloadIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { dec, formatMoney } from '@/utils/money';
import { documentPath, gstApi, gstFiles, keys, type Gstr1, type Gstr1Section } from '../api';
import { FilingCard, fyOf, MissingPeriod, SectionTable, usePeriodParams, type Column } from '../components/return-page-parts';
import { NotFiledFromHereNote, ReturnWarnings, useStateLabel } from '../components/returns-shared';

type Taxes = { taxable: string; igst: string; cgst: string; sgst: string; cess: string };
type Totals = Gstr1['b2b']['totals'];

const INVOICE_TYPE: Record<string, string> = { R: 'Regular', SEWP: 'SEZ with payment', SEWOP: 'SEZ without payment', DE: 'Deemed export' };
const SUPPLY: Record<string, string> = { inter_state: 'Inter-state', intra_state: 'Intra-state' };

function taxColumns<T extends Taxes>(): Column<T>[] {
  return [
    { header: 'Taxable value', numeric: true, cell: (r) => <Money value={r.taxable} /> },
    { header: 'IGST', numeric: true, cell: (r) => <Money value={r.igst} /> },
    { header: 'CGST', numeric: true, cell: (r) => <Money value={r.cgst} /> },
    { header: 'SGST', numeric: true, cell: (r) => <Money value={r.sgst} /> },
    { header: 'Cess', numeric: true, cell: (r) => <Money value={r.cess} /> },
  ];
}
const taxFooter = (t: Taxes) => [<Money key="t" value={t.taxable} />, <Money key="i" value={t.igst} />, <Money key="c" value={t.cgst} />, <Money key="s" value={t.sgst} />, <Money key="x" value={t.cess} />];

function DocLink({ type, id, number }: { type: 'invoice' | 'credit_note'; id: string; number: string }) {
  const to = documentPath(type, id);
  return to ? <Link to={to} className="font-medium text-accent hover:underline">{number}</Link> : <>{number}</>;
}

function SectionCard({ title, description, children, csv }: { title: string; description: string; children: ReactNode; csv: string | null }) {
  return (
    <Card>
      <CardHeader
        title={title}
        description={description}
        action={csv && (
          <Button variant="outline" size="sm" asChild icon={<DownloadIcon />}>
            <a href={csv} download>CSV<span className="sr-only"> of {title}</span></a>
          </Button>
        )}
      />
      {children}
    </Card>
  );
}

const countLabel = (t: Totals, noun = 'document') => `${String(t.documents)} ${noun}${t.documents === 1 ? '' : 's'} · value ${formatMoney(t.value)}`;

/** GSTR-1 for one period: sections prepared from approved invoices and credit notes, warnings, downloads and the filing record. */
export default function Gstr1Page() {
  const { can } = useSession();
  const period = usePeriodParams();
  const stateLabel = useStateLabel();
  const [tab, setTab] = useState<Gstr1Section>('b2b');
  const q = useQuery({
    queryKey: keys.gstr1(period?.from ?? '', period?.to ?? ''),
    queryFn: ({ signal }) => gstApi.gstr1(period?.from ?? '', period?.to ?? '', signal),
    enabled: period !== null,
  });
  const r = q.data;
  const crumbs = [{ label: 'GST & Tax', to: '/gst' }, { label: 'GST returns', to: period ? `/gst/returns?fy=${String(fyOf(period.from))}` : '/gst/returns' }, { label: 'GSTR-1' }];
  const csv = (section: Gstr1Section) => (period && can('gst', 'export') ? gstFiles.gstr1Csv(period.from, period.to, section) : null);

  if (!period) {
    return (
      <PageContainer>
        <PageHeader title="GSTR-1" breadcrumbs={crumbs} />
        <MissingPeriod title="GSTR-1" />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title={r ? `GSTR-1 · ${r.period.label}` : 'GSTR-1'}
        description="Statement of outward supplies, prepared from approved invoices and credit notes dated in the period."
        breadcrumbs={crumbs}
        actions={
          r && can('gst', 'export') && r.gstin && (
            <Button variant="outline" asChild icon={<DownloadIcon />}>
              <a href={gstFiles.gstr1Json(period.from, period.to)} download>Download JSON (draft for the offline tool)</a>
            </Button>
          )
        }
      />
      <NotFiledFromHereNote id="gstr1-note">
        The JSON download is a draft in the GST offline tool&apos;s format: import and validate it in the offline tool before you upload it on the portal.
      </NotFiledFromHereNote>

      {q.error ? (
        <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
      ) : !r ? (
        <Card className="space-y-3 p-5"><Skeleton className="h-20 w-full" /><Skeleton className="h-64 w-full" /></Card>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <ReturnWarnings warnings={r.warnings} />
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <StatTile label="Taxable value" value={<Money value={r.liability.taxable} />} empty={dec(r.liability.taxable).isZero()} hint="Taxable supplies less credit notes" />
                <StatTile label="IGST" value={<Money value={r.liability.igst} />} empty={dec(r.liability.igst).isZero()} />
                <StatTile label="CGST" value={<Money value={r.liability.cgst} />} empty={dec(r.liability.cgst).isZero()} />
                <StatTile label="SGST" value={<Money value={r.liability.sgst} />} empty={dec(r.liability.sgst).isZero()} />
              </div>
              <p className="text-xs text-muted-foreground">
                GSTIN {r.gstin ?? 'not set'} · {r.legalName} · return period {r.period.fp} · prepared {formatDate(r.preparedAt.slice(0, 10))}
              </p>
            </div>
            <FilingCard returnType="gstr1" period={r.period} filing={r.filing} />
          </div>

          <Tabs value={tab} onValueChange={(v) => { setTab(v as Gstr1Section); }}>
            <TabsList label="GSTR-1 sections">
              <TabsTrigger value="b2b">B2B ({r.b2b.totals.documents})</TabsTrigger>
              <TabsTrigger value="b2cl">B2CL ({r.b2cl.totals.documents})</TabsTrigger>
              <TabsTrigger value="b2cs">B2CS</TabsTrigger>
              <TabsTrigger value="exp">Exports ({r.exp.totals.documents})</TabsTrigger>
              <TabsTrigger value="cdnr">CDNR ({r.cdnr.totals.documents})</TabsTrigger>
              <TabsTrigger value="cdnur">CDNUR ({r.cdnur.totals.documents})</TabsTrigger>
              <TabsTrigger value="nil">Nil / exempt</TabsTrigger>
              <TabsTrigger value="hsn">HSN summary</TabsTrigger>
              <TabsTrigger value="docs">Documents</TabsTrigger>
            </TabsList>

            <TabsContent value="b2b" className="pt-4">
              <SectionCard title="4A, 4B, 6B, 6C — B2B invoices" description={`Supplies to registered customers, SEZ units and deemed exports, by rate. ${countLabel(r.b2b.totals, 'invoice')}.`} csv={csv('b2b')}>
                <SectionTable
                  caption="B2B invoices by rate"
                  rows={r.b2b.rows}
                  rowKey={(x) => `${x.documentId}-${x.rate}`}
                  empty="No B2B invoices in this period."
                  columns={[
                    { header: 'GSTIN', cell: (x) => <span className="font-mono text-xs">{x.gstin || '—'}</span> },
                    { header: 'Customer', cell: (x) => x.customerName },
                    { header: 'Invoice', cell: (x) => <DocLink type="invoice" id={x.documentId} number={x.number} /> },
                    { header: 'Date', cell: (x) => formatDate(x.date) },
                    { header: 'Value', numeric: true, cell: (x) => <Money value={x.value} /> },
                    { header: 'Place of supply', cell: (x) => stateLabel(x.placeOfSupply) },
                    { header: 'Type', cell: (x) => INVOICE_TYPE[x.invoiceType] ?? x.invoiceType },
                    { header: 'Rate', numeric: true, cell: (x) => `${x.rate}%` },
                    ...taxColumns<(typeof r.b2b.rows)[number]>(),
                  ]}
                  footer={['Total', '', '', '', <Money key="v" value={r.b2b.totals.value} />, '', '', '', ...taxFooter(r.b2b.totals)]}
                />
              </SectionCard>
            </TabsContent>

            <TabsContent value="b2cl" className="pt-4">
              <SectionCard
                title="5 — B2C large invoices"
                description={`Inter-state invoices to unregistered customers with an invoice value above ${formatMoney(r.b2clLimit)} (from 1 August 2024, Notification No. 12/2024–Central Tax; ₹2,50,000 before). ${countLabel(r.b2cl.totals, 'invoice')}.`}
                csv={csv('b2cl')}
              >
                <SectionTable
                  caption="B2C large invoices by rate"
                  rows={r.b2cl.rows}
                  rowKey={(x) => `${x.documentId}-${x.rate}`}
                  empty="No B2C large invoices in this period."
                  columns={[
                    { header: 'Invoice', cell: (x) => <DocLink type="invoice" id={x.documentId} number={x.number} /> },
                    { header: 'Date', cell: (x) => formatDate(x.date) },
                    { header: 'Customer', cell: (x) => x.customerName },
                    { header: 'Value', numeric: true, cell: (x) => <Money value={x.value} /> },
                    { header: 'Place of supply', cell: (x) => stateLabel(x.placeOfSupply) },
                    { header: 'Rate', numeric: true, cell: (x) => `${x.rate}%` },
                    ...taxColumns<(typeof r.b2cl.rows)[number]>(),
                  ]}
                  footer={['Total', '', '', <Money key="v" value={r.b2cl.totals.value} />, '', '', ...taxFooter(r.b2cl.totals)]}
                />
              </SectionCard>
            </TabsContent>

            <TabsContent value="b2cs" className="pt-4">
              <SectionCard title="7 — B2C small (others)" description="Other supplies to unregistered customers, by place of supply and rate, net of their credit notes." csv={csv('b2cs')}>
                <SectionTable
                  caption="B2C small supplies by place of supply and rate"
                  rows={r.b2cs.rows}
                  rowKey={(x) => `${x.placeOfSupply}-${x.supplyType}-${x.rate}`}
                  empty="No B2C small supplies in this period."
                  columns={[
                    { header: 'Place of supply', cell: (x) => stateLabel(x.placeOfSupply) },
                    { header: 'Supply type', cell: (x) => SUPPLY[x.supplyType] ?? x.supplyType },
                    { header: 'Rate', numeric: true, cell: (x) => `${x.rate}%` },
                    ...taxColumns<(typeof r.b2cs.rows)[number]>(),
                  ]}
                  footer={['Total', '', '', ...taxFooter(r.b2cs.totals)]}
                />
              </SectionCard>
            </TabsContent>

            <TabsContent value="exp" className="pt-4">
              <SectionCard title="6A — Exports" description={`Invoices to overseas customers: with payment of IGST (WPAY) or under bond / LUT (WOPAY). ${countLabel(r.exp.totals, 'invoice')}.`} csv={csv('exp')}>
                <SectionTable
                  caption="Export invoices by rate"
                  rows={r.exp.rows}
                  rowKey={(x) => `${x.documentId}-${x.rate}`}
                  empty="No exports in this period."
                  columns={[
                    { header: 'Export type', cell: (x) => (x.exportType === 'WPAY' ? 'WPAY — with IGST' : 'WOPAY — without IGST') },
                    { header: 'Invoice', cell: (x) => <DocLink type="invoice" id={x.documentId} number={x.number} /> },
                    { header: 'Date', cell: (x) => formatDate(x.date) },
                    { header: 'Customer', cell: (x) => x.customerName },
                    { header: 'Value', numeric: true, cell: (x) => <Money value={x.value} /> },
                    { header: 'Rate', numeric: true, cell: (x) => `${x.rate}%` },
                    ...taxColumns<(typeof r.exp.rows)[number]>(),
                  ]}
                  footer={['Total', '', '', '', <Money key="v" value={r.exp.totals.value} />, '', ...taxFooter(r.exp.totals)]}
                />
              </SectionCard>
            </TabsContent>

            <TabsContent value="cdnr" className="pt-4">
              <SectionCard title="9B — Credit notes (registered)" description={`Credit notes to registered customers. ${countLabel(r.cdnr.totals, 'note')}.`} csv={csv('cdnr')}>
                <SectionTable
                  caption="Credit notes to registered customers by rate"
                  rows={r.cdnr.rows}
                  rowKey={(x) => `${x.documentId}-${x.rate}`}
                  empty="No credit notes to registered customers in this period."
                  columns={[
                    { header: 'GSTIN', cell: (x) => <span className="font-mono text-xs">{x.gstin || '—'}</span> },
                    { header: 'Customer', cell: (x) => x.customerName },
                    { header: 'Credit note', cell: (x) => <DocLink type="credit_note" id={x.documentId} number={x.number} /> },
                    { header: 'Date', cell: (x) => formatDate(x.date) },
                    { header: 'Against invoice', cell: (x) => x.originalInvoiceNumber ?? '—' },
                    { header: 'Value', numeric: true, cell: (x) => <Money value={x.value} /> },
                    { header: 'Rate', numeric: true, cell: (x) => `${x.rate}%` },
                    ...taxColumns<(typeof r.cdnr.rows)[number]>(),
                  ]}
                  footer={['Total', '', '', '', '', <Money key="v" value={r.cdnr.totals.value} />, '', ...taxFooter(r.cdnr.totals)]}
                />
              </SectionCard>
            </TabsContent>

            <TabsContent value="cdnur" className="pt-4">
              <SectionCard title="9B — Credit notes (unregistered)" description={`Credit notes for exports and for B2C large invoices. ${countLabel(r.cdnur.totals, 'note')}.`} csv={csv('cdnur')}>
                <SectionTable
                  caption="Credit notes to unregistered customers by rate"
                  rows={r.cdnur.rows}
                  rowKey={(x) => `${x.documentId}-${x.rate}`}
                  empty="No such credit notes in this period."
                  columns={[
                    { header: 'Type', cell: (x) => x.urType },
                    { header: 'Credit note', cell: (x) => <DocLink type="credit_note" id={x.documentId} number={x.number} /> },
                    { header: 'Date', cell: (x) => formatDate(x.date) },
                    { header: 'Customer', cell: (x) => x.customerName },
                    { header: 'Against invoice', cell: (x) => x.originalInvoiceNumber ?? '—' },
                    { header: 'Value', numeric: true, cell: (x) => <Money value={x.value} /> },
                    { header: 'Rate', numeric: true, cell: (x) => `${x.rate}%` },
                    ...taxColumns<(typeof r.cdnur.rows)[number]>(),
                  ]}
                  footer={['Total', '', '', '', '', <Money key="v" value={r.cdnur.totals.value} />, '', ...taxFooter(r.cdnur.totals)]}
                />
              </SectionCard>
            </TabsContent>

            <TabsContent value="nil" className="pt-4">
              <SectionCard title="8 — Nil rated, exempt and non-GST supplies" description="Lines with a nil-rated, exempt or non-GST rate (and lines without a tax rate), net of credit notes." csv={csv('nil')}>
                <SectionTable
                  caption="Nil rated, exempt and non-GST supplies"
                  rows={r.nil.rows}
                  rowKey={(x) => x.supplyType}
                  empty="No such supplies."
                  columns={[
                    { header: 'Description', cell: (x) => x.label },
                    { header: 'Nil rated', numeric: true, cell: (x) => <Money value={x.nilRated} /> },
                    { header: 'Exempted', numeric: true, cell: (x) => <Money value={x.exempt} /> },
                    { header: 'Non-GST', numeric: true, cell: (x) => <Money value={x.nonGst} /> },
                  ]}
                  footer={['Total', <Money key="n" value={r.nil.totals.nilRated} />, <Money key="e" value={r.nil.totals.exempt} />, <Money key="g" value={r.nil.totals.nonGst} />]}
                />
              </SectionCard>
            </TabsContent>

            <TabsContent value="hsn" className="pt-4">
              <SectionCard title="12 — HSN-wise summary" description="All lines of the period by HSN/SAC, unit quantity code and rate; credit notes reduce the figures. Services are reported without a quantity (UQC NA)." csv={csv('hsn')}>
                {(['b2b', 'b2c'] as const).map((part) => (
                  <div key={part} className="border-t border-border first:border-t-0">
                    <h3 className="px-5 pt-4 text-sm font-semibold text-foreground">{part === 'b2b' ? 'B2B (registered customers)' : 'B2C (unregistered customers and exports)'}</h3>
                    <SectionTable
                      caption={`HSN summary, ${part === 'b2b' ? 'B2B' : 'B2C'}`}
                      rows={r.hsn[part]}
                      rowKey={(x) => `${x.hsnSac}-${x.uqc}-${x.rate}`}
                      empty="No lines."
                      columns={[
                        { header: 'HSN/SAC', cell: (x) => <span className="font-mono text-xs">{x.hsnSac || '—'}</span> },
                        { header: 'Description', cell: (x) => <span className="line-clamp-2 max-w-60">{x.description}</span> },
                        { header: 'UQC', cell: (x) => x.uqc },
                        { header: 'Quantity', numeric: true, cell: (x) => x.quantity },
                        { header: 'Rate', numeric: true, cell: (x) => `${x.rate}%` },
                        { header: 'Total value', numeric: true, cell: (x) => <Money value={x.totalValue} /> },
                        ...taxColumns<(typeof r.hsn.b2b)[number]>(),
                      ]}
                    />
                  </div>
                ))}
              </SectionCard>
            </TabsContent>

            <TabsContent value="docs" className="pt-4">
              <SectionCard title="13 — Documents issued" description="Invoice and credit note number series used in the period; void documents count as cancelled." csv={csv('docs')}>
                <SectionTable
                  caption="Documents issued"
                  rows={r.documentsIssued}
                  rowKey={(x) => `${x.nature}-${x.series}`}
                  empty="No documents issued in this period."
                  columns={[
                    { header: 'Nature of document', cell: (x) => x.natureLabel },
                    { header: 'From', cell: (x) => x.from },
                    { header: 'To', cell: (x) => x.to },
                    { header: 'Total', numeric: true, cell: (x) => x.total },
                    { header: 'Cancelled', numeric: true, cell: (x) => x.cancelled },
                    { header: 'Net issued', numeric: true, cell: (x) => x.net },
                  ]}
                />
              </SectionCard>
            </TabsContent>
          </Tabs>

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
