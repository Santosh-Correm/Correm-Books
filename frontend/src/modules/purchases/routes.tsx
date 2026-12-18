import { Navigate, type RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Purchases: purchase orders → bills → payments made, plus vendor credits, purchase returns and recurring bills. */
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
  { path: 'purchases/recurring-bills/new', handle: { title: 'New recurring bill' }, ...guarded('purchases', 'create', () => import('./pages/RecurringBillFormPage')) },
  { path: 'purchases/recurring-bills/:id', handle: { title: 'Recurring bill' }, ...guarded('purchases', 'view', () => import('./pages/RecurringBillDetailPage')) },
  { path: 'purchases/recurring-bills/:id/edit', handle: { title: 'Edit recurring bill' }, ...guarded('purchases', 'edit', () => import('./pages/RecurringBillFormPage')) },
  { path: 'purchases/returns', handle: { title: 'Purchase returns' }, ...guarded('purchases', 'view', () => import('./pages/PurchaseReturnsPage')) },
  { path: 'purchases/returns/new', handle: { title: 'New purchase return' }, ...guarded('purchases', 'create', () => import('./pages/PurchaseReturnFormPage')) },
  { path: 'purchases/returns/:id', handle: { title: 'Purchase return' }, ...guarded('purchases', 'view', () => import('./pages/PurchaseReturnDetailPage')) },
  { path: 'purchases/returns/:id/edit', handle: { title: 'Edit purchase return' }, ...guarded('purchases', 'edit', () => import('./pages/PurchaseReturnFormPage')) },
];
