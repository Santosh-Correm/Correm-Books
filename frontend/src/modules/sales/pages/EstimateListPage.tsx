import { DocListPage } from '@/components/trade/DocListPage';
import { estimateConfig } from '../docs';

export default function EstimateListPage() {
  return <DocListPage config={estimateConfig} />;
}
