import { DocFormPage } from '@/components/trade/DocFormPage';
import { invoiceConfig } from '../docs';

export default function InvoiceFormPage() {
  return <DocFormPage config={invoiceConfig} />;
}
