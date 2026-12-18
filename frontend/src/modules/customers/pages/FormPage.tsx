import { PartyFormPage } from '@/components/party/PartyFormPage';
import { customerConfig } from '../api';

export default function FormPage() {
  return <PartyFormPage config={customerConfig} />;
}
