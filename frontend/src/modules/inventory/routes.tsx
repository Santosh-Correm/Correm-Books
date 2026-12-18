import { Navigate, type RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Module 7 — items (goods and services). Stock and warehouses have no backend yet. */
export const inventoryRoutes: RouteObject[] = [
  { path: 'inventory', element: <Navigate to="/inventory/items" replace /> },
  { path: 'inventory/items', handle: { title: 'Items' }, ...guarded('items', 'view', () => import('./pages/ItemListPage')) },
  { path: 'inventory/items/new', handle: { title: 'New item' }, ...guarded('items', 'create', () => import('./pages/ItemFormPage')) },
  { path: 'inventory/items/:id', handle: { title: 'Item' }, ...guarded('items', 'view', () => import('./pages/ItemDetailPage')) },
  { path: 'inventory/items/:id/edit', handle: { title: 'Edit item' }, ...guarded('items', 'edit', () => import('./pages/ItemFormPage')) },
  { path: 'inventory/stock', handle: { title: 'Stock & Warehouses' }, ...guarded('items', 'view', () => import('./pages/StockPage')) },
];
