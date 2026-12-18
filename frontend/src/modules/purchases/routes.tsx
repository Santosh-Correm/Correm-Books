import { Navigate, type RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Purchases: purchase orders → bills → payments made, plus vendor credits. */
export const purchaseRoutes: RouteObject[] = [
  { path: 'purchases', element: <Navigate to="/purchases/bills" replace /> },
  { path: 'purchases/orders', handle: { title: 'Purchase orders' }, ...guarded('purchases', 'view', () => import('./pages/PurchaseOrderListPage')) },
  { path: 'purchases/orders/new', handle: { title: 'New purchase order' }, ...guarded('purchases', 'create', () => import('./pages/PurchaseOrderFormPage')) },
  { path: 'purchases/orders/:id', handle: { title: 'Purchase order' }, ...guarded('purchases', 'view', () => import('./pages/PurchaseOrderDetailPage')) },
  { path: 'purchases/orders/:id/edit', handle: { title: 'Edit purchase order' }, ...guarded('purchases', 'edit', () => import('./pages/PurchaseOrderFormPage')) },
  { path: 'purchases/bills', handle: { title: 'Bills' }, ...guarded('purchases', 'view', () => import('./pages/BillListPage')) },
  { path: 'purchases/bills/new', handle: { title: 'New bill' }, ...guarded('purchases', 'create', () => import('./pages/BillFormPage')) },
  { path: 'purchases/bills/:id', handle: { title: 'Bill' }, ...guarded('purchases', 'view', () => import('./pages/BillDetailPage')) },
  { path: 'purchases/bills/:id/edit', handle: { title: 'Edit bill' }, ...guarded('purchases', 'edit', () => import('./pages/BillFormPage')) },
  { path: 'purchases/payments', handle: { title: 'Payments made' }, ...guarded('purchases', 'view', () => import('./pages/PaymentListPage')) },
  { path: 'purchases/payments/new', handle: { title: 'Record payment' }, ...guarded('purchases', 'create', () => import('./pages/PaymentFormPage')) },
  { path: 'purchases/payments/:id', handle: { title: 'Payment made' }, ...guarded('purchases', 'view', () => import('./pages/PaymentDetailPage')) },
  { path: 'purchases/vendor-credits', handle: { title: 'Vendor credits' }, ...guarded('purchases', 'view', () => import('./pages/VendorCreditListPage')) },
  { path: 'purchases/vendor-credits/new', handle: { title: 'New vendor credit' }, ...guarded('purchases', 'create', () => import('./pages/VendorCreditFormPage')) },
  { path: 'purchases/vendor-credits/:id', handle: { title: 'Vendor credit' }, ...guarded('purchases', 'view', () => import('./pages/VendorCreditDetailPage')) },
  { path: 'purchases/vendor-credits/:id/edit', handle: { title: 'Edit vendor credit' }, ...guarded('purchases', 'edit', () => import('./pages/VendorCreditFormPage')) },
  { path: 'purchases/recurring-bills', handle: { title: 'Recurring bills' }, ...guarded('purchases', 'view', () => import('./pages/RecurringBillsPage')) },
  { path: 'purchases/returns', handle: { title: 'Purchase returns' }, ...guarded('purchases', 'view', () => import('./pages/PurchaseReturnsPage')) },
];
