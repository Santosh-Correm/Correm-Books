import { DocListPage } from '@/components/trade/DocListPage';
import { purchaseReturnConfig } from '../docs';

/** Purchases → Purchase returns: goods sent back against bills (search, status incl. "credited", vendor, period). */
export default function PurchaseReturnsPage() {
  return <DocListPage config={purchaseReturnConfig} />;
}
