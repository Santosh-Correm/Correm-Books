import { DocDetailPage } from '@/components/trade/DocDetailPage';
import { purchaseOrderConfig } from '../docs';

export default function PurchaseOrderDetailPage() {
  return <DocDetailPage config={purchaseOrderConfig} />;
}
