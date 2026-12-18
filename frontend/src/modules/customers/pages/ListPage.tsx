import { PartyListPage } from '@/components/party/PartyListPage';
import { customerConfig } from '../api';

export default function ListPage() {
  return <PartyListPage config={customerConfig} />;
}
