import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Module 10 — expenses with approval, reimbursement and void. */
export const expenseRoutes: RouteObject[] = [
  { path: 'expenses', handle: { title: 'Expenses' }, ...guarded('expenses', 'view', () => import('./pages/ExpenseListPage')) },
  { path: 'expenses/new', handle: { title: 'Record expense' }, ...guarded('expenses', 'create', () => import('./pages/ExpenseFormPage')) },
  { path: 'expenses/:id', handle: { title: 'Expense' }, ...guarded('expenses', 'view', () => import('./pages/ExpenseDetailPage')) },
  { path: 'expenses/:id/edit', handle: { title: 'Edit expense' }, ...guarded('expenses', 'edit', () => import('./pages/ExpenseFormPage')) },
];
