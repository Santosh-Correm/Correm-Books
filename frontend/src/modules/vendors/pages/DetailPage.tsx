import { PartyDetailPage } from '@/components/party/PartyDetailPage';
import { vendorConfig } from '../api';

export default function DetailPage() {
  return <PartyDetailPage config={vendorConfig} />;
}
