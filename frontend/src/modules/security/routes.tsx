import type { RouteObject } from 'react-router';
import { guarded, page } from '@/app/router/lazy';

/** Security: everyone sees their own account, permissions and sessions; the audit log needs audit:view. */
export const securityRoutes: RouteObject[] = [
  { path: 'security', handle: { title: 'Security & Users' }, ...page(() => import('./pages/SecurityPage')) },
  { path: 'security/audit-log', handle: { title: 'Audit log' }, ...guarded('audit', 'view', () => import('./pages/AuditLogPage')) },
];
