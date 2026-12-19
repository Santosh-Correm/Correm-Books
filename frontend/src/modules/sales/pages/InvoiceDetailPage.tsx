import { DocDetailPage } from '@/components/trade/DocDetailPage';
import type { DocConfig } from '@/components/trade/types';
import { EInvoicePanel } from '@/modules/gst/components/e-invoice';
import { invoiceConfig } from '../docs';

/** invoiceConfig plus the e-invoice panel (IRN details entered by the user; shown to roles that can see GST). */
const config: DocConfig = {
  ...invoiceConfig,
  notice: (d) => (
    <>
      {invoiceConfig.notice?.(d)}
      <EInvoicePanel type="invoice" id={d.id} docStatus={d.status} />
    </>
  ),
};

export default function InvoiceDetailPage() {
  return <DocDetailPage config={config} />;
}
