import { NotAvailablePage } from '@/components/feedback/not-available-page';

export default function DeliveryChallansPage() {
  return (
    <NotAvailablePage
      title="Delivery challans"
      feature="Delivery challans"
      reason="The backend has no delivery-challan document yet (see FRONTEND_BACKEND_API_GAPS.md). Goods sent against an order can be invoiced from the sales order."
      alternatives={[{ label: 'Sales orders', to: '/sales/orders' }]}
      breadcrumbs={[{ label: 'Sales', to: '/sales/invoices' }, { label: 'Delivery challans' }]}
    />
  );
}
