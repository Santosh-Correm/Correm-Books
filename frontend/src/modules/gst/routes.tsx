import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Module 8 — GST & Tax (paths match src/app/navigation.ts). */
export const gstRoutes: RouteObject[] = [
  { path: 'gst', handle: { title: 'GST summary' }, ...guarded('gst', 'view', () => import('./pages/GstSummaryPage')) },
  { path: 'gst/tax-rates', handle: { title: 'Tax rates' }, ...guarded('gst', 'view', () => import('./pages/TaxRatesPage')) },
  { path: 'gst/filing', handle: { title: 'Returns & e-invoicing' }, ...guarded('gst', 'view', () => import('./pages/FilingPage')) },
];
