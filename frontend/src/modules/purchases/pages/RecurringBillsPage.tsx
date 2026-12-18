import { NotAvailablePage } from '@/components/feedback/not-available-page';

export default function RecurringBillsPage() {
  return (
    <NotAvailablePage
      title="Recurring bills"
      feature="Recurring bill profiles"
      reason="The backend has no recurring-bill profiles or scheduler yet (see FRONTEND_BACKEND_API_GAPS.md). Bills are entered one at a time."
      alternatives={[{ label: 'Enter a bill', to: '/purchases/bills/new' }, { label: 'Bills', to: '/purchases/bills' }]}
      breadcrumbs={[{ label: 'Purchases', to: '/purchases/bills' }, { label: 'Recurring bills' }]}
    />
  );
}
