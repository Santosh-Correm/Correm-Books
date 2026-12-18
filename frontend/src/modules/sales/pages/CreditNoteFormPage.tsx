import { DocFormPage } from '@/components/trade/DocFormPage';
import { creditNoteConfig } from '../docs';

export default function CreditNoteFormPage() {
  return <DocFormPage config={creditNoteConfig} />;
}
