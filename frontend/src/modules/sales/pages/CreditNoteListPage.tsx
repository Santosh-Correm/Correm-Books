import { DocListPage } from '@/components/trade/DocListPage';
import { creditNoteConfig } from '../docs';

export default function CreditNoteListPage() {
  return <DocListPage config={creditNoteConfig} />;
}
