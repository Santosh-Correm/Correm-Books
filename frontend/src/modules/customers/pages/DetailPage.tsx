import { PartyDetailPage } from '@/components/party/PartyDetailPage';
import { customerConfig } from '../api';

export default function DetailPage() {
  return <PartyDetailPage config={customerConfig} />;
}
