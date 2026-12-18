import { DocDetailPage } from '@/components/trade/DocDetailPage';
import { purchaseReturnConfig } from '../docs';

/** One purchase return: printable document, mark as returned / create vendor credit / void, linked bill and credit, history. */
export default function PurchaseReturnDetailPage() {
  return <DocDetailPage config={purchaseReturnConfig} />;
}
