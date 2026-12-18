import { NotAvailablePage } from '@/components/feedback/not-available-page';

/** Stock levels, warehouses, adjustments and transfers: the backend has no stock ledger yet. */
export default function StockPage() {
  return (
    <NotAvailablePage
      title="Stock & Warehouses"
      feature="Stock tracking"
      breadcrumbs={[{ label: 'Inventory', to: '/inventory/items' }, { label: 'Stock & Warehouses' }]}
      reason={
        <>
          CORREM BOOKS has no stock ledger yet: there are no endpoints for stock quantities, warehouses, stock adjustments, transfers or inventory
          valuation, and the backend refuses to switch on stock tracking for an item. So no stock figures are shown here rather than invented ones.
          Items (goods and services) with their prices, HSN/SAC codes and GST rates are fully managed under Items.
        </>
      }
      alternatives={[{ label: 'Go to Items', to: '/inventory/items' }]}
    />
  );
}
