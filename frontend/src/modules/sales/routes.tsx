import { Navigate, type RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Sales: estimates → sales orders → (delivery challans) → invoices → payments received, plus credit notes and recurring invoices. */
export const salesRoutes: RouteObject[] = [
  { path: 'sales', element: <Navigate to="/sales/invoices" replace /> },
  { path: 'sales/estimates', handle: { title: 'Estimates' }, ...guarded('sales', 'view', () => import('./pages/EstimateListPage')) },
  { path: 'sales/estimates/new', handle: { title: 'New estimate' }, ...guarded('sales', 'create', () => import('./pages/EstimateFormPage')) },
  { path: 'sales/estimates/:id', handle: { title: 'Estimate' }, ...guarded('sales', 'view', () => import('./pages/EstimateDetailPage')) },
  { path: 'sales/estimates/:id/edit', handle: { title: 'Edit estimate' }, ...guarded('sales', 'edit', () => import('./pages/EstimateFormPage')) },
  { path: 'sales/orders', handle: { title: 'Sales orders' }, ...guarded('sales', 'view', () => import('./pages/SalesOrderListPage')) },
  { path: 'sales/orders/new', handle: { title: 'New sales order' }, ...guarded('sales', 'create', () => import('./pages/SalesOrderFormPage')) },
  { path: 'sales/orders/:id', handle: { title: 'Sales order' }, ...guarded('sales', 'view', () => import('./pages/SalesOrderDetailPage')) },
  { path: 'sales/orders/:id/edit', handle: { title: 'Edit sales order' }, ...guarded('sales', 'edit', () => import('./pages/SalesOrderFormPage')) },
  { path: 'sales/invoices', handle: { title: 'Invoices' }, ...guarded('sales', 'view', () => import('./pages/InvoiceListPage')) },
  { path: 'sales/invoices/new', handle: { title: 'New invoice' }, ...guarded('sales', 'create', () => import('./pages/InvoiceFormPage')) },
  { path: 'sales/invoices/:id', handle: { title: 'Invoice' }, ...guarded('sales', 'view', () => import('./pages/InvoiceDetailPage')) },
  { path: 'sales/invoices/:id/edit', handle: { title: 'Edit invoice' }, ...guarded('sales', 'edit', () => import('./pages/InvoiceFormPage')) },
  { path: 'sales/payments', handle: { title: 'Payments received' }, ...guarded('sales', 'view', () => import('./pages/PaymentListPage')) },
  { path: 'sales/payments/new', handle: { title: 'Record payment' }, ...guarded('sales', 'create', () => import('./pages/PaymentFormPage')) },
  { path: 'sales/payments/:id', handle: { title: 'Payment received' }, ...guarded('sales', 'view', () => import('./pages/PaymentDetailPage')) },
  { path: 'sales/credit-notes', handle: { title: 'Credit notes' }, ...guarded('sales', 'view', () => import('./pages/CreditNoteListPage')) },
  { path: 'sales/credit-notes/new', handle: { title: 'New credit note' }, ...guarded('sales', 'create', () => import('./pages/CreditNoteFormPage')) },
  { path: 'sales/credit-notes/:id', handle: { title: 'Credit note' }, ...guarded('sales', 'view', () => import('./pages/CreditNoteDetailPage')) },
  { path: 'sales/credit-notes/:id/edit', handle: { title: 'Edit credit note' }, ...guarded('sales', 'edit', () => import('./pages/CreditNoteFormPage')) },
  { path: 'sales/recurring-invoices', handle: { title: 'Recurring invoices' }, ...guarded('sales', 'view', () => import('./pages/RecurringInvoicesPage')) },
  { path: 'sales/recurring-invoices/new', handle: { title: 'New recurring invoice' }, ...guarded('sales', 'create', () => import('./pages/RecurringInvoiceFormPage')) },
  { path: 'sales/recurring-invoices/:id', handle: { title: 'Recurring invoice' }, ...guarded('sales', 'view', () => import('./pages/RecurringInvoiceDetailPage')) },
  { path: 'sales/recurring-invoices/:id/edit', handle: { title: 'Edit recurring invoice' }, ...guarded('sales', 'edit', () => import('./pages/RecurringInvoiceFormPage')) },
  { path: 'sales/delivery-challans', handle: { title: 'Delivery challans' }, ...guarded('sales', 'view', () => import('./pages/DeliveryChallansPage')) },
  { path: 'sales/delivery-challans/new', handle: { title: 'New delivery challan' }, ...guarded('sales', 'create', () => import('./pages/DeliveryChallanFormPage')) },
  { path: 'sales/delivery-challans/:id', handle: { title: 'Delivery challan' }, ...guarded('sales', 'view', () => import('./pages/DeliveryChallanDetailPage')) },
  { path: 'sales/delivery-challans/:id/edit', handle: { title: 'Edit delivery challan' }, ...guarded('sales', 'edit', () => import('./pages/DeliveryChallanFormPage')) },
];
