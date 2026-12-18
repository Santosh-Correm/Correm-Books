import { PaymentDetailPage } from '@/components/trade/payments';
import { customerPaymentConfig } from '../payments';

export default function CustomerPaymentDetailPage() {
  return <PaymentDetailPage config={customerPaymentConfig} />;
}
