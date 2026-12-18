import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

export const vendorRoutes: RouteObject[] = [
  { path: 'vendors', handle: { title: 'Vendors' }, ...guarded('vendors', 'view', () => import('./pages/ListPage')) },
  { path: 'vendors/new', handle: { title: 'New vendor' }, ...guarded('vendors', 'create', () => import('./pages/FormPage')) },
  { path: 'vendors/:id', handle: { title: 'Vendor' }, ...guarded('vendors', 'view', () => import('./pages/DetailPage')) },
  { path: 'vendors/:id/edit', handle: { title: 'Edit vendor' }, ...guarded('vendors', 'edit', () => import('./pages/FormPage')) },
];
