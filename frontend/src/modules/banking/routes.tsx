import type { RouteObject } from 'react-router';
import { guarded } from '@/app/router/lazy';

/** M06 Banking: accounts, statement lines (review, match, categorise), imports, reconciliations and transfers. */
export const bankingRoutes: RouteObject[] = [
  { path: 'banking', handle: { title: 'Banking' }, ...guarded('banking', 'view', () => import('./pages/OverviewPage')) },
  { path: 'banking/accounts/:accountId', handle: { title: 'Bank account' }, ...guarded('banking', 'view', () => import('./pages/AccountPage')) },
  { path: 'banking/reconciliations/:id', handle: { title: 'Reconciliation' }, ...guarded('banking', 'view', () => import('./pages/ReconciliationPage')) },
  { path: 'banking/transfers', handle: { title: 'Transfers' }, ...guarded('banking', 'view', () => import('./pages/TransfersPage')) },
  { path: 'banking/transfers/new', handle: { title: 'New transfer' }, ...guarded('banking', 'create', () => import('./pages/TransferFormPage')) },
  { path: 'banking/transfers/:id', handle: { title: 'Transfer' }, ...guarded('banking', 'view', () => import('./pages/TransferDetailPage')) },
];
