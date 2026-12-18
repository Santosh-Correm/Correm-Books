import { DocListPage } from '@/components/trade/DocListPage';
import { billConfig } from '../docs';

export default function BillListPage() {
  return <DocListPage config={billConfig} />;
}
