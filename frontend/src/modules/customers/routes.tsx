import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

export const customerRoutes: RouteObject[] = [
  { path: 'customers', handle: { title: 'Customers' }, ...guarded('customers', 'view', () => import('./pages/ListPage')) },
  { path: 'customers/new', handle: { title: 'New customer' }, ...guarded('customers', 'create', () => import('./pages/FormPage')) },
  { path: 'customers/:id', handle: { title: 'Customer' }, ...guarded('customers', 'view', () => import('./pages/DetailPage')) },
  { path: 'customers/:id/edit', handle: { title: 'Edit customer' }, ...guarded('customers', 'edit', () => import('./pages/FormPage')) },
];
