import { PaymentFormPage } from '@/components/trade/payments';
import { vendorPaymentConfig } from '../payments';

export default function VendorPaymentFormPage() {
  return <PaymentFormPage config={vendorPaymentConfig} />;
}
