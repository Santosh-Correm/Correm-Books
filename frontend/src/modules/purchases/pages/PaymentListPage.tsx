import { PaymentListPage } from '@/components/trade/payments';
import { vendorPaymentConfig } from '../payments';

export default function VendorPaymentListPage() {
  return <PaymentListPage config={vendorPaymentConfig} />;
}
