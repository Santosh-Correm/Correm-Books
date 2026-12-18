import { DocDetailPage } from '@/components/trade/DocDetailPage';
import { invoiceConfig } from '../docs';

export default function InvoiceDetailPage() {
  return <DocDetailPage config={invoiceConfig} />;
}
