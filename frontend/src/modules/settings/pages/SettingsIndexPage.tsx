import { PageContainer, PageHeader } from '@/components/layout/page';
import { SettingsHub } from '../components/settings-hub';

/** Settings index (Zoho-style); the same content opens as a popup from the account menu. */
export default function SettingsIndexPage() {
  return (
    <PageContainer>
      <PageHeader title="Settings" description="How CORREM BOOKS works for your organisation, and your own preferences." />
      <SettingsHub />
    </PageContainer>
  );
}
