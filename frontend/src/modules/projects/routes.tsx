import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Projects and timesheets: projects with tasks and staff, logged time, the timer and invoicing to Sales drafts. */
export const projectRoutes: RouteObject[] = [
  { path: 'projects', handle: { title: 'Projects' }, ...guarded('projects', 'view', () => import('./pages/ProjectListPage')) },
  { path: 'projects/new', handle: { title: 'New project' }, ...guarded('projects', 'create', () => import('./pages/ProjectFormPage')) },
  { path: 'projects/timesheets', handle: { title: 'Timesheets' }, ...guarded('projects', 'view', () => import('./pages/TimesheetsPage')) },
  { path: 'projects/:id', handle: { title: 'Project' }, ...guarded('projects', 'view', () => import('./pages/ProjectDetailPage')) },
  { path: 'projects/:id/edit', handle: { title: 'Edit project' }, ...guarded('projects', 'edit', () => import('./pages/ProjectFormPage')) },
];
