import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { SessionProvider, type Me } from '@/app/providers/session';
import { hasPermission, type PermissionMap } from '@/utils/permissions';

/** Test-only users: permissions as the backend's roles grant them (fixture values, no real data). */
export const PERMISSIONS: Record<'admin' | 'viewer', PermissionMap> = {
  admin: Object.fromEntries(['customers', 'vendors', 'items', 'sales', 'purchases', 'expenses', 'banking', 'accounting', 'gst', 'reports', 'documents', 'settings', 'audit'].map((r) => [r, ['view', 'create', 'edit', 'delete', 'approve', 'export']])),
  viewer: Object.fromEntries(['customers', 'vendors', 'items', 'sales', 'purchases', 'expenses', 'banking', 'accounting', 'gst', 'reports', 'documents'].map((r) => [r, ['view']])),
};

export function testSession(role: 'admin' | 'viewer') {
  const me = {
    user: { id: 'u-test', name: 'Test User', email: 'user@example.test' },
    organisation: { id: '9001', name: 'Test organisation' },
    role,
    permissions: PERMISSIONS[role],
  } as unknown as Me;
  return { me, can: (r: Parameters<typeof hasPermission>[1], a: Parameters<typeof hasPermission>[2]) => hasPermission(PERMISSIONS[role], r, a) };
}

/** Renders `element` at `path` inside a data router (needed by useBlocker), React Query and a session. */
export function renderRoute(element: ReactNode, { path, url, role = 'admin', extra = [] }: { path: string; url: string; role?: 'admin' | 'viewer'; extra?: { path: string; element: ReactNode }[] }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const router = createMemoryRouter([{ path, element }, ...extra], { initialEntries: [url] });
  const utils = render(
    <QueryClientProvider client={qc}>
      <SessionProvider value={testSession(role)}>
        <RouterProvider router={router} />
      </SessionProvider>
    </QueryClientProvider>,
  );
  return { ...utils, router };
}
