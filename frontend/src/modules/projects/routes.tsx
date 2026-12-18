import type { RouteObject } from 'react-router';
import { page } from '@/app/router/lazy';

export const projectRoutes: RouteObject[] = [{ path: 'projects/*', handle: { title: 'Projects' }, ...page(() => import('./pages/ProjectsPage')) }];
