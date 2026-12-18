import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { SessionGate } from '@/app/providers/session';
import { AuthErrorPage, NoAccessPage, NotFoundPage, OrganisationDeletedPage } from '@/app/system-pages/StatusPages';
import { AppLayout } from '@/layouts/AppLayout';
import { accountingRoutes } from '@/modules/accounting/routes';
import { automationRoutes } from '@/modules/automation/routes';
import { bankingRoutes } from '@/modules/banking/routes';
import { customerRoutes } from '@/modules/customers/routes';
import { dashboardRoutes } from '@/modules/dashboard/routes';
import { employeeRoutes } from '@/modules/employees/routes';
import { expenseRoutes } from '@/modules/expenses/routes';
import { gstRoutes } from '@/modules/gst/routes';
import { integrationRoutes } from '@/modules/integrations/routes';
import { inventoryRoutes } from '@/modules/inventory/routes';
import { projectRoutes } from '@/modules/projects/routes';
import { purchaseRoutes } from '@/modules/purchases/routes';
import { reportRoutes } from '@/modules/reports/routes';
import { salesRoutes } from '@/modules/sales/routes';
import { securityRoutes } from '@/modules/security/routes';
import { settingsRoutes } from '@/modules/settings/routes';
import { vendorRoutes } from '@/modules/vendors/routes';
import { page } from './lazy';
import { RouteErrorPage } from './route-error';

/** Every module owns its routes; this file only puts them under the authenticated shell. */
export const appRoutes: RouteObject[] = [
  ...dashboardRoutes,
  ...customerRoutes,
  ...vendorRoutes,
  ...salesRoutes,
  ...purchaseRoutes,
  ...accountingRoutes,
  ...bankingRoutes,
  ...expenseRoutes,
  ...inventoryRoutes,
  ...gstRoutes,
  ...reportRoutes,
  ...employeeRoutes,
  ...projectRoutes,
  ...automationRoutes,
  ...securityRoutes,
  ...integrationRoutes,
  ...settingsRoutes,
];

export const routes: RouteObject[] = [
  {
    // A failure outside the app shell (sign-in, status pages, the shell itself) gets a full-page message.
    errorElement: <RouteErrorPage fullPage />,
    children: [
      // Pages that work without a session.
      { path: '/dev/sign-in', ...page(() => import('@/app/system-pages/DevSignInPage')) },
      { path: '/auth/error', element: <AuthErrorPage /> },
      { path: '/no-access', element: <NoAccessPage /> },
      { path: '/organisation-deleted', element: <OrganisationDeletedPage /> },
      // Everything else needs a session (GET /me); without one the browser goes to suite sign-in.
      {
        path: '/',
        element: (
          <SessionGate>
            <AppLayout />
          </SessionGate>
        ),
        children: [
          {
            // A page that fails to open is replaced by a message; the header and sidebar keep working.
            errorElement: <RouteErrorPage />,
            children: [{ index: true, element: <Navigate to="/dashboard" replace /> }, ...appRoutes, { path: '*', element: <NotFoundPage />, handle: { title: 'Not found' } }],
          },
        ],
      },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
