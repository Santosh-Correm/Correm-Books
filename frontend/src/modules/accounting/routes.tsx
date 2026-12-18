import { Navigate, type RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** Module 5 — Accounting (paths match src/app/navigation.ts). */
export const accountingRoutes: RouteObject[] = [
  { path: 'accounting', element: <Navigate to="/accounting/chart-of-accounts" replace /> },
  { path: 'accounting/chart-of-accounts', handle: { title: 'Chart of accounts' }, ...guarded('accounting', 'view', () => import('./pages/ChartOfAccountsPage')) },
  { path: 'accounting/chart-of-accounts/:id', handle: { title: 'Account' }, ...guarded('accounting', 'view', () => import('./pages/AccountDetailPage')) },
  { path: 'accounting/journals', handle: { title: 'Journals' }, ...guarded('accounting', 'view', () => import('./pages/JournalsPage')) },
  { path: 'accounting/journals/new', handle: { title: 'New manual journal' }, ...guarded('accounting', 'create', () => import('./pages/JournalFormPage')) },
  { path: 'accounting/journals/:id', handle: { title: 'Journal entry' }, ...guarded('accounting', 'view', () => import('./pages/JournalDetailPage')) },
  { path: 'accounting/general-ledger', handle: { title: 'General ledger' }, ...guarded('reports', 'view', () => import('./pages/GeneralLedgerPage')) },
  { path: 'accounting/trial-balance', handle: { title: 'Trial balance' }, ...guarded('reports', 'view', () => import('./pages/TrialBalancePage')) },
  { path: 'accounting/budgets', handle: { title: 'Budgets' }, ...guarded('accounting', 'view', () => import('./pages/BudgetsPage')) },
  { path: 'accounting/budgets/new', handle: { title: 'New budget' }, ...guarded('accounting', 'create', () => import('./pages/BudgetFormPage')) },
  { path: 'accounting/budgets/:id', handle: { title: 'Budget' }, ...guarded('accounting', 'view', () => import('./pages/BudgetDetailPage')) },
  { path: 'accounting/budgets/:id/edit', handle: { title: 'Edit budget' }, ...guarded('accounting', 'edit', () => import('./pages/BudgetFormPage')) },
];
