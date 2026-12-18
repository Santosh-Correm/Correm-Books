import type { ReactNode } from 'react';
import { PageContainer, PageHeader, type Crumb } from '@/components/layout/page';
import { NotAvailable } from './states';

/** A whole page for a capability the backend does not offer yet (no fake data, no dead buttons). */
export function NotAvailablePage({ title, feature, reason, alternatives, breadcrumbs, children }: { title: string; feature: string; reason: ReactNode; alternatives?: { label: string; to: string }[]; breadcrumbs?: Crumb[]; children?: ReactNode }) {
  return (
    <PageContainer>
      <PageHeader title={title} breadcrumbs={breadcrumbs} />
      <div className="rounded-lg border border-border bg-surface">
        <NotAvailable feature={feature} reason={reason} alternatives={alternatives} />
      </div>
      {children}
    </PageContainer>
  );
}
