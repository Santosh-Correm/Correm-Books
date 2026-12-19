import { Navigate, type RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Module 8 — GST & Tax (paths match src/app/navigation.ts). */
export const gstRoutes: RouteObject[] = [
  { path: 'gst', handle: { title: 'GST summary' }, ...guarded('gst', 'view', () => import('./pages/GstSummaryPage')) },
  { path: 'gst/tax-rates', handle: { title: 'Tax rates' }, ...guarded('gst', 'view', () => import('./pages/TaxRatesPage')) },
  { path: 'gst/returns', handle: { title: 'GST returns' }, ...guarded('gst', 'view', () => import('./pages/ReturnsPage')) },
  { path: 'gst/returns/gstr1', handle: { title: 'GSTR-1' }, ...guarded('gst', 'view', () => import('./pages/Gstr1Page')) },
  { path: 'gst/returns/gstr3b', handle: { title: 'GSTR-3B' }, ...guarded('gst', 'view', () => import('./pages/Gstr3bPage')) },
  { path: 'gst/e-invoices', handle: { title: 'e-Invoices' }, ...guarded('gst', 'view', () => import('./pages/EInvoicesPage')) },
  // The former "not available" page: old links and bookmarks go to the returns.
  { path: 'gst/filing', element: <Navigate to="/gst/returns" replace /> },
];
