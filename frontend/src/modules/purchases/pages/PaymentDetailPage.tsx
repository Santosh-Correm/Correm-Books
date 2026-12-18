import { PaymentDetailPage } from '@/components/trade/payments';
import { vendorPaymentConfig } from '../payments';

export default function VendorPaymentDetailPage() {
  return <PaymentDetailPage config={vendorPaymentConfig} />;
}
