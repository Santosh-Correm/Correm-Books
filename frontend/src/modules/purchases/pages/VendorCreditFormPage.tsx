import { DocFormPage } from '@/components/trade/DocFormPage';
import { vendorCreditConfig } from '../docs';

export default function VendorCreditFormPage() {
  return <DocFormPage config={vendorCreditConfig} />;
}
