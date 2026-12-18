import { PartyFormPage } from '@/components/party/PartyFormPage';
import { vendorConfig } from '../api';

export default function FormPage() {
  return <PartyFormPage config={vendorConfig} />;
}
