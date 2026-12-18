import { DocListPage } from '@/components/trade/DocListPage';
import { salesOrderConfig } from '../docs';

export default function SalesOrderListPage() {
  return <DocListPage config={salesOrderConfig} />;
}
