import { DocFormPage } from '@/components/trade/DocFormPage';
import { estimateConfig } from '../docs';

export default function EstimateFormPage() {
  return <DocFormPage config={estimateConfig} />;
}
