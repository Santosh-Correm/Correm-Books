import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Automation & Approvals: the approvals queue from real lists; rules and policies are not available. */
export const automationRoutes: RouteObject[] = [
  { path: 'automation', handle: { title: 'Automation & Approvals' }, ...guarded('approvals', 'view', () => import('./pages/AutomationPage')) },
];
