import { PaymentListPage } from '@/components/trade/payments';
import { customerPaymentConfig } from '../payments';

export default function CustomerPaymentListPage() {
  return <PaymentListPage config={customerPaymentConfig} />;
}
