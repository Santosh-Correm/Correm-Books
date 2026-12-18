import { NotAvailablePage } from '@/components/feedback/not-available-page';

export default function RecurringInvoicesPage() {
  return (
    <NotAvailablePage
      title="Recurring invoices"
      feature="Recurring invoice profiles"
      reason="The backend has no recurring-invoice profiles or scheduler yet (see FRONTEND_BACKEND_API_GAPS.md). Invoices are created one at a time."
      alternatives={[{ label: 'Create an invoice', to: '/sales/invoices/new' }, { label: 'Invoices', to: '/sales/invoices' }]}
      breadcrumbs={[{ label: 'Sales', to: '/sales/invoices' }, { label: 'Recurring invoices' }]}
    />
  );
}
