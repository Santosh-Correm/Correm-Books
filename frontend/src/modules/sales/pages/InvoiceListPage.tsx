import { DocListPage } from '@/components/trade/DocListPage';
import { invoiceConfig } from '../docs';

export default function InvoiceListPage() {
  return <DocListPage config={invoiceConfig} />;
}
