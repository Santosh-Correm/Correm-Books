import { DocListPage } from '@/components/trade/DocListPage';
import { deliveryChallanConfig } from '../delivery-challans';

/** Sales → Delivery challans: the list (status incl. "Invoiced", challan type, customer, period). */
export default function DeliveryChallansPage() {
  return <DocListPage config={deliveryChallanConfig} />;
}
