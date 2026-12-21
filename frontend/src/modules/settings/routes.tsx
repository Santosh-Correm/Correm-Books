import type { RouteObject } from 'react-router';
import { guarded, page } from '@/app/router/lazy';

/**
 * Settings sections. Organisation settings need settings:view (changes need
 * settings:edit; the lock date needs accounting:approve). "My preferences" is
 * every user's own and has no permission.
 */
export const settingsRoutes: RouteObject[] = [
  { path: 'settings', handle: { title: 'Settings' }, ...guarded('settings', 'view', () => import('./pages/SettingsIndexPage')) },
  { path: 'settings/organisation', handle: { title: 'Organisation profile' }, ...guarded('settings', 'view', () => import('./pages/OrganisationPage')) },
  { path: 'settings/numbering', handle: { title: 'Numbering' }, ...guarded('settings', 'view', () => import('./pages/NumberingPage')) },
  { path: 'settings/payment-terms', handle: { title: 'Payment terms' }, ...guarded('settings', 'view', () => import('./pages/PaymentTermsPage')) },
  { path: 'settings/lock-date', handle: { title: 'Transaction lock' }, ...guarded('settings', 'view', () => import('./pages/LockDatePage')) },
  { path: 'settings/preferences', handle: { title: 'My preferences' }, ...page(() => import('./pages/PreferencesPage')) },
  { path: 'help', handle: { title: 'Help & Tutorial' }, ...page(() => import('./pages/HelpPage')) },
];
