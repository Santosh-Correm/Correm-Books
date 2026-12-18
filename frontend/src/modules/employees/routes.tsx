import type { RouteObject } from 'react-router';
import { page } from '@/app/router/lazy';

export const employeeRoutes: RouteObject[] = [{ path: 'employees', handle: { title: 'Employees & Payroll' }, ...page(() => import('./pages/EmployeesPage')) }];
