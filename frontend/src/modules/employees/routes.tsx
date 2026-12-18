import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Employees, payroll runs and the statutory payroll settings. Static paths come before `:id` ones. */
export const employeeRoutes: RouteObject[] = [
  { path: 'employees', handle: { title: 'Employees' }, ...guarded('employees', 'view', () => import('./pages/EmployeeListPage')) },
  { path: 'employees/new', handle: { title: 'New employee' }, ...guarded('employees', 'create', () => import('./pages/EmployeeFormPage')) },
  { path: 'employees/payroll', handle: { title: 'Payroll' }, ...guarded('payroll', 'view', () => import('./pages/PayrollRunListPage')) },
  { path: 'employees/payroll/new', handle: { title: 'New payroll run' }, ...guarded('payroll', 'create', () => import('./pages/PayrollRunFormPage')) },
  { path: 'employees/payroll/settings', handle: { title: 'Payroll settings' }, ...guarded('payroll', 'view', () => import('./pages/PayrollSettingsPage')) },
  { path: 'employees/payroll/statutory-summary', handle: { title: 'Statutory deductions summary' }, ...guarded('payroll', 'view', () => import('./pages/StatutorySummaryPage')) },
  { path: 'employees/payroll/:id', handle: { title: 'Payroll run' }, ...guarded('payroll', 'view', () => import('./pages/PayrollRunDetailPage')) },
  { path: 'employees/payroll/:id/edit', handle: { title: 'Edit payroll run' }, ...guarded('payroll', 'edit', () => import('./pages/PayrollRunFormPage')) },
  { path: 'employees/payroll/:id/summary', handle: { title: 'Payroll summary' }, ...guarded('payroll', 'view', () => import('./pages/PayrollSummaryPage')) },
  { path: 'employees/payroll/:id/statements/:employeeId', handle: { title: 'Pay statement' }, ...guarded('payroll', 'view', () => import('./pages/PayStatementPage')) },
  { path: 'employees/:id', handle: { title: 'Employee' }, ...guarded('employees', 'view', () => import('./pages/EmployeeDetailPage')) },
  { path: 'employees/:id/edit', handle: { title: 'Edit employee' }, ...guarded('employees', 'edit', () => import('./pages/EmployeeFormPage')) },
];
