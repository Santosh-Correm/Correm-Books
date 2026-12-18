import { PaymentFormPage } from '@/components/trade/payments';
import { customerPaymentConfig } from '../payments';

export default function CustomerPaymentFormPage() {
  return <PaymentFormPage config={customerPaymentConfig} />;
}
