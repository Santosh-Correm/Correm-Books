import { DocFormPage } from '@/components/trade/DocFormPage';
import { purchaseOrderConfig } from '../docs';

export default function PurchaseOrderFormPage() {
  return <DocFormPage config={purchaseOrderConfig} />;
}
