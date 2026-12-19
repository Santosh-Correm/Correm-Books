import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DataTable, DateRangeFilter } from '@/components/data-display/data-table';
import { Money } from '@/components/data-display/money';
import { EmptyState, InlineAlert } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DocumentIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate, formatDateTime } from '@/utils/dates';
import { documentPath, gstApi, keys, type EInvoiceDocumentType, type EInvoicePendingDocument, type EInvoiceRecord } from '../api';
import { IrnText, PrepareJsonDialog, RecordCancellationDialog, RecordIrnDialog } from '../components/e-invoice';

type Tab = 'pending' | 'active' | 'cancelled';
const TABS: Tab[] = ['pending', 'active', 'cancelled'];
const TYPE_LABEL: Record<EInvoiceDocumentType, string> = { invoice: 'Invoice', credit_note: 'Credit note' };
const TREATMENT: Record<string, string> = {
  registered_business: 'Registered business',
  registered_composition: 'Composition dealer',
  special_economic_zone: 'SEZ',
  deemed_export: 'Deemed export',
  overseas: 'Export',
};

function DocCell({ type, id, number }: { type: EInvoiceDocumentType; id: string; number: string }) {
  const to = documentPath(type, id);
  return (
    <div className="flex flex-col">
      {to ? <Link to={to} className="font-medium text-accent hover:underline">{number}</Link> : <span>{number}</span>}
      <span className="text-xs text-muted-foreground">{TYPE_LABEL[type]}</span>
    </div>
  );
}

type Dialog =
  | { kind: 'json' | 'record'; type: EInvoiceDocumentType; id: string; number: string }
  | { kind: 'cancel'; record: EInvoiceRecord };

const pendingCol = createColumnHelper<EInvoicePendingDocument>();
const recordCol = createColumnHelper<EInvoiceRecord>();

/** e-Invoicing records: documents awaiting an IRN, recorded IRNs and recorded cancellations. Nothing here talks to the IRP. */
export default function EInvoicesPage() {
  const { can } = useSession();
  const lp = useListParams(['tab', 'from', 'to'], { pageSize: 25 });
  const tab: Tab = TABS.includes(lp.filters.tab as Tab) ? (lp.filters.tab as Tab) : 'pending';
  const range = { ...(lp.filters.from ? { from: lp.filters.from } : {}), ...(lp.filters.to ? { to: lp.filters.to } : {}) };
  const pendingQuery = { page: lp.page, pageSize: lp.pageSize, ...range };
  const listQuery = { page: lp.page, pageSize: lp.pageSize, status: tab === 'cancelled' ? ('cancelled' as const) : ('active' as const), ...range };
  const pending = useQuery({ queryKey: keys.eInvoicePending(pendingQuery), queryFn: ({ signal }) => gstApi.eInvoicePending(pendingQuery, signal), placeholderData: keepPreviousData, enabled: tab === 'pending' });
  const records = useQuery({ queryKey: keys.eInvoiceList(listQuery), queryFn: ({ signal }) => gstApi.eInvoiceList(listQuery, signal), placeholderData: keepPreviousData, enabled: tab !== 'pending' });
  const enabledQ = useQuery({ queryKey: keys.eInvoicePending({ page: 1, pageSize: 1 }), queryFn: ({ signal }) => gstApi.eInvoicePending({ page: 1, pageSize: 1 }, signal), staleTime: 60_000 });
  const enabled = enabledQ.data?.meta.eInvoicingEnabled;
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const close = (o: boolean) => { if (!o) setDialog(null); };

  const pendingColumns = [
    pendingCol.accessor('number', { header: 'Document', meta: { hideable: false }, cell: (c) => <DocCell type={c.row.original.documentType} id={c.row.original.documentId} number={c.getValue()} /> }),
    pendingCol.accessor('date', { header: 'Date', cell: (c) => formatDate(c.getValue()) }),
    pendingCol.accessor('customerName', { header: 'Customer', cell: (c) => c.getValue() }),
    pendingCol.accessor('gstTreatment', { header: 'Supply', cell: (c) => TREATMENT[c.getValue()] ?? c.getValue() }),
    pendingCol.accessor('total', { header: 'Total', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
    pendingCol.display({
      id: 'actions',
      header: () => <span className="sr-only">Actions</span>,
      meta: { hideable: false },
      cell: (c) => {
        const d = c.row.original;
        if (!enabled) return null;
        return (
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => { setDialog({ kind: 'json', type: d.documentType, id: d.documentId, number: d.number }); }}>
              Prepare JSON<span className="sr-only"> for {d.number}</span>
            </Button>
            {can('gst', 'edit') && (
              <Button variant="secondary" size="sm" onClick={() => { setDialog({ kind: 'record', type: d.documentType, id: d.documentId, number: d.number }); }}>
                Record IRN<span className="sr-only"> for {d.number}</span>
              </Button>
            )}
          </div>
        );
      },
    }),
  ];

  const recordColumns = [
    recordCol.accessor('documentNumber', { header: 'Document', meta: { hideable: false }, cell: (c) => <DocCell type={c.row.original.documentType} id={c.row.original.documentId} number={c.getValue()} /> }),
    recordCol.accessor('documentDate', { header: 'Date', cell: (c) => formatDate(c.getValue()) }),
    recordCol.accessor('customerName', { header: 'Customer', cell: (c) => c.getValue() }),
    recordCol.accessor('irn', { header: 'IRN', cell: (c) => <span className="block max-w-56"><IrnText irn={c.getValue()} /></span> }),
    recordCol.accessor('ackNumber', { header: 'Ack no.', cell: (c) => <span className="font-mono text-xs">{c.getValue()}</span> }),
    recordCol.accessor('ackDate', { header: 'Ack date', cell: (c) => formatDateTime(c.getValue()) }),
    recordCol.accessor('recordedBy', { header: 'Recorded by', cell: (c) => <span>{c.getValue()}<span className="block text-xs text-muted-foreground">Entered manually</span></span> }),
    ...(tab === 'cancelled'
      ? [recordCol.accessor('cancelReasonLabel', { header: 'Cancellation', cell: (c) => <span>{c.getValue() ?? '—'}<span className="block text-xs text-muted-foreground">{c.row.original.cancelRemarks}</span></span> })]
      : [
          recordCol.display({
            id: 'actions',
            header: () => <span className="sr-only">Actions</span>,
            meta: { hideable: false },
            cell: (c) =>
              can('gst', 'edit') && (
                <div className="flex justify-end">
                  <Button variant="outline" size="sm" onClick={() => { setDialog({ kind: 'cancel', record: c.row.original }); }}>
                    Record cancellation<span className="sr-only"> for {c.row.original.documentNumber}</span>
                  </Button>
                </div>
              ),
          }),
        ]),
  ];

  const toolbar = <DateRangeFilter from={lp.filters.from} to={lp.filters.to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />;
  const paging = {
    onPageChange: (page: number) => { lp.update({ page }, false); },
    onPageSizeChange: (pageSize: number) => { lp.update({ pageSize }); },
  };

  return (
    <PageContainer>
      <PageHeader
        title="e-Invoices"
        description="Prepare e-invoice JSON for the Invoice Registration Portal (IRP) and keep the IRNs you receive with your invoices and credit notes."
        breadcrumbs={[{ label: 'GST & Tax', to: '/gst' }, { label: 'e-Invoices' }]}
        actions={
          <Button variant="outline" asChild>
            <Link to="/gst/returns">GST returns</Link>
          </Button>
        }
      />

      <div className="mb-6 space-y-3">
        <InlineAlert tone="warning" title="Not connected to the IRP">
          CORREM BOOKS does not generate IRNs. Upload the JSON on the IRP yourself, then record the IRN, acknowledgement number and date it shows. Recorded details are
          entered manually and are not verified with the IRP.
        </InlineAlert>
        {enabled === false && (
          <InlineAlert tone="info" title="e-Invoicing is turned off">
            Turn it on in{' '}
            {can('settings', 'view') ? (
              <Link to="/settings/organisation" className="font-medium text-accent underline underline-offset-2 hover:decoration-2">Settings → Organisation</Link>
            ) : (
              'Settings → Organisation'
            )}{' '}
            to prepare JSON and record IRNs. Records made earlier stay listed here.
          </InlineAlert>
        )}
      </div>

      <Tabs value={tab} onValueChange={(v) => { lp.update({ tab: v === 'pending' ? undefined : v }); }}>
        <TabsList label="e-Invoice records">
          <TabsTrigger value="pending">Awaiting IRN</TabsTrigger>
          <TabsTrigger value="active">IRN recorded</TabsTrigger>
          <TabsTrigger value="cancelled">Cancelled</TabsTrigger>
        </TabsList>
        <TabsContent value="pending" className="pt-4">
          <DataTable
            id="e-invoices-pending"
            caption="Approved documents awaiting an IRN"
            columns={pendingColumns}
            data={pending.data?.items}
            meta={pending.data?.meta}
            isLoading={pending.isPending}
            error={pending.error}
            onRetry={() => void pending.refetch()}
            {...paging}
            rowKey={(r) => `${r.documentType}-${r.documentId}`}
            toolbar={toolbar}
            empty={<EmptyState icon={<DocumentIcon />} title="Nothing awaiting an IRN" description="Approved invoices and credit notes to registered businesses, SEZ units and export customers appear here until you record their IRN." />}
          />
        </TabsContent>
        {(['active', 'cancelled'] as const).map((t) => (
          <TabsContent key={t} value={t} className="pt-4">
            {tab === t && (
              <DataTable
                id={`e-invoices-${t}`}
                caption={t === 'active' ? 'Recorded IRNs' : 'Recorded IRN cancellations'}
                columns={recordColumns}
                data={records.data?.items}
                meta={records.data?.meta}
                isLoading={records.isPending}
                error={records.error}
                onRetry={() => void records.refetch()}
                {...paging}
                rowKey={(r) => r.id}
                toolbar={toolbar}
                empty={
                  <EmptyState
                    icon={<DocumentIcon />}
                    title={t === 'active' ? 'No IRNs recorded' : 'No cancellations recorded'}
                    description={t === 'active' ? 'Record the IRN of a document after you register it on the IRP.' : 'IRNs recorded as cancelled on the IRP appear here.'}
                  />
                }
              />
            )}
          </TabsContent>
        ))}
      </Tabs>

      {dialog?.kind === 'json' && <PrepareJsonDialog open onOpenChange={close} type={dialog.type} id={dialog.id} number={dialog.number} />}
      {dialog?.kind === 'record' && <RecordIrnDialog open onOpenChange={close} type={dialog.type} id={dialog.id} number={dialog.number} />}
      {dialog?.kind === 'cancel' && <RecordCancellationDialog open onOpenChange={close} record={dialog.record} />}
    </PageContainer>
  );
}
