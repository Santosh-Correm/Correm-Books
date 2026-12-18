import { Navigate, type RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Module 7 — items, and stock: warehouses, inventory adjustments, transfer orders and inventory reports (FIFO). */
export const inventoryRoutes: RouteObject[] = [
  { path: 'inventory', element: <Navigate to="/inventory/items" replace /> },
  { path: 'inventory/items', handle: { title: 'Items' }, ...guarded('items', 'view', () => import('./pages/ItemListPage')) },
  { path: 'inventory/items/new', handle: { title: 'New item' }, ...guarded('items', 'create', () => import('./pages/ItemFormPage')) },
  { path: 'inventory/items/:id', handle: { title: 'Item' }, ...guarded('items', 'view', () => import('./pages/ItemDetailPage')) },
  { path: 'inventory/items/:id/edit', handle: { title: 'Edit item' }, ...guarded('items', 'edit', () => import('./pages/ItemFormPage')) },
  { path: 'inventory/stock', handle: { title: 'Stock & Warehouses' }, ...guarded('items', 'view', () => import('./pages/StockPage')) },
  { path: 'inventory/warehouses', handle: { title: 'Warehouses' }, ...guarded('items', 'view', () => import('./pages/WarehousesPage')) },
  { path: 'inventory/adjustments', handle: { title: 'Inventory adjustments' }, ...guarded('items', 'view', () => import('./pages/AdjustmentListPage')) },
  { path: 'inventory/adjustments/new', handle: { title: 'New inventory adjustment' }, ...guarded('items', 'create', () => import('./pages/AdjustmentFormPage')) },
  { path: 'inventory/adjustments/:id', handle: { title: 'Inventory adjustment' }, ...guarded('items', 'view', () => import('./pages/AdjustmentDetailPage')) },
  { path: 'inventory/adjustments/:id/edit', handle: { title: 'Edit inventory adjustment' }, ...guarded('items', 'edit', () => import('./pages/AdjustmentFormPage')) },
  { path: 'inventory/transfer-orders', handle: { title: 'Transfer orders' }, ...guarded('items', 'view', () => import('./pages/TransferListPage')) },
  { path: 'inventory/transfer-orders/new', handle: { title: 'New transfer order' }, ...guarded('items', 'create', () => import('./pages/TransferFormPage')) },
  { path: 'inventory/transfer-orders/:id', handle: { title: 'Transfer order' }, ...guarded('items', 'view', () => import('./pages/TransferDetailPage')) },
  { path: 'inventory/transfer-orders/:id/edit', handle: { title: 'Edit transfer order' }, ...guarded('items', 'edit', () => import('./pages/TransferFormPage')) },
  { path: 'inventory/reports', element: <Navigate to="/inventory/reports/inventory-summary" replace /> },
  { path: 'inventory/reports/inventory-summary', handle: { title: 'Inventory summary' }, ...guarded('items', 'view', () => import('./pages/InventorySummaryReportPage')) },
  { path: 'inventory/reports/valuation', handle: { title: 'Inventory valuation' }, ...guarded('reports', 'view', () => import('./pages/InventoryValuationReportPage')) },
  { path: 'inventory/reports/movement-summary', handle: { title: 'Stock movement summary' }, ...guarded('reports', 'view', () => import('./pages/StockMovementReportPage')) },
];
