import type { RouteObject } from 'react-router';
import { page } from '@/app/router/lazy';

export const dashboardRoutes: RouteObject[] = [{ path: 'dashboard', handle: { title: 'Dashboard' }, ...page(() => import('./pages/DashboardPage')) }];
