import { NotAvailablePage } from '@/components/feedback/not-available-page';

export default function PurchaseReturnsPage() {
  return (
    <NotAvailablePage
      title="Purchase returns"
      feature="Purchase returns"
      reason="The backend has no purchase-return document yet (see FRONTEND_BACKEND_API_GAPS.md). Record a vendor credit for goods sent back."
      alternatives={[{ label: 'New vendor credit', to: '/purchases/vendor-credits/new' }]}
      breadcrumbs={[{ label: 'Purchases', to: '/purchases/bills' }, { label: 'Purchase returns' }]}
    />
  );
}
