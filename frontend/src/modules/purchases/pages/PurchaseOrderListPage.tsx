import { DocListPage } from '@/components/trade/DocListPage';
import { purchaseOrderConfig } from '../docs';

export default function PurchaseOrderListPage() {
  return <DocListPage config={purchaseOrderConfig} />;
}
