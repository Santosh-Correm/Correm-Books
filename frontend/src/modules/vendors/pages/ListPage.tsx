import { PartyListPage } from '@/components/party/PartyListPage';
import { vendorConfig } from '../api';

export default function ListPage() {
  return <PartyListPage config={vendorConfig} />;
}
