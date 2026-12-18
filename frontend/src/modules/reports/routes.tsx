import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Report centre and every backend report. The GST summary is guarded by gst:view, like its endpoint. */
export const reportRoutes: RouteObject[] = [
  { path: 'reports', handle: { title: 'Reports' }, ...guarded('reports', 'view', () => import('./pages/ReportsCentrePage')) },
  { path: 'reports/gst-summary', handle: { title: 'GST summary' }, ...guarded('gst', 'view', () => import('./pages/GstSummaryReportPage')) },
  { path: 'reports/:report', handle: { title: 'Report' }, ...guarded('reports', 'view', () => import('./pages/ReportPage')) },
];
