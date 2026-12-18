import { DocListPage } from '@/components/trade/DocListPage';
import { vendorCreditConfig } from '../docs';

export default function VendorCreditListPage() {
  return <DocListPage config={vendorCreditConfig} />;
}
