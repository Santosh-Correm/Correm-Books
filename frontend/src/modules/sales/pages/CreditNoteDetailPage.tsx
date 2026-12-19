import { DocDetailPage } from '@/components/trade/DocDetailPage';
import type { DocConfig } from '@/components/trade/types';
import { EInvoicePanel } from '@/modules/gst/components/e-invoice';
import { creditNoteConfig } from '../docs';

/** creditNoteConfig plus the e-invoice panel (IRN details entered by the user; shown to roles that can see GST). */
const config: DocConfig = {
  ...creditNoteConfig,
  notice: (d) => (
    <>
      {creditNoteConfig.notice?.(d)}
      <EInvoicePanel type="credit_note" id={d.id} docStatus={d.status} />
    </>
  ),
};

export default function CreditNoteDetailPage() {
  return <DocDetailPage config={config} />;
}
