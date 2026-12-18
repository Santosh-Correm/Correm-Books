import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Integrations & APIs: API reference, CSV import/export hub and connector status. */
export const integrationRoutes: RouteObject[] = [
  { path: 'integrations', handle: { title: 'Integrations & APIs' }, ...guarded('integrations', 'view', () => import('./pages/IntegrationsPage')) },
];
