import { DocFormPage } from '@/components/trade/DocFormPage';
import { salesOrderConfig } from '../docs';

export default function SalesOrderFormPage() {
  return <DocFormPage config={salesOrderConfig} />;
}
