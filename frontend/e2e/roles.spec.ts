import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { authFile, trackErrors, type TestUser } from './support';

/**
 * Roles and permissions (read-only, test organisation 9001). The expectations are written from the backend's
 * permission matrix (backend/src/platform/permissions/permissions.ts), not from the frontend's navigation,
 * so a drift between the two shows up here.
 */

type Role = 'admin' | 'accountant' | 'staff' | 'viewer';
const RESOURCES = ['customers', 'vendors', 'items', 'sales', 'purchases', 'expenses', 'banking', 'accounting', 'gst', 'reports', 'projects', 'employees', 'payroll', 'approvals', 'documents', 'settings', 'integrations', 'audit', 'users'] as const;
type Resource = (typeof RESOURCES)[number];
const ALL = ['view', 'create', 'edit', 'delete', 'approve', 'export'];
const TRANSACTIONAL: Resource[] = ['customers', 'vendors', 'items', 'sales', 'purchases', 'expenses', 'projects', 'documents'];
const grant = (entries: [Resource[], string[]][]): Record<Resource, string[]> => {
  const m = Object.fromEntries(RESOURCES.map((r) => [r, [] as string[]])) as Record<Resource, string[]>;
  for (const [rs, actions] of entries) for (const r of rs) m[r] = actions;
  return m;
};
const MATRIX: Record<Role, Record<Resource, string[]>> = {
  admin: grant([[[...RESOURCES], ALL]]),
  accountant: grant([
    [[...TRANSACTIONAL, 'banking', 'accounting', 'gst'], ALL],
    // Employee records and pay are confidential: admins and accountants only.
    [['employees', 'payroll'], ALL],
    [['reports'], ['view', 'export']],
    [['approvals'], ['view', 'approve']],
    [['settings', 'integrations', 'users'], ['view']],
    [['audit'], ['view', 'export']],
  ]),
  staff: grant([
    [TRANSACTIONAL, ['view', 'create', 'edit']],
    [['approvals', 'settings'], ['view']],
  ]),
  viewer: grant([[[...TRANSACTIONAL, 'banking', 'accounting', 'gst', 'reports', 'approvals'], ['view']]]),
};
const can = (role: Role, r: Resource, a: string) => MATRIX[role][r].includes(a);

/** Sidebar modules and the permission each needs (none = everyone). */
const MODULES: [string, Resource | null][] = [
  ['Dashboard', null], ['Customers', 'customers'], ['Vendors', 'vendors'], ['Sales', 'sales'], ['Purchases', 'purchases'], ['Accounting', 'accounting'],
  ['Banking', 'banking'], ['Expenses', 'expenses'], ['Inventory', 'items'], ['GST & Tax', 'gst'], ['Reports', 'reports'], ['Employees & Payroll', 'employees'],
  ['Projects', 'projects'], ['Automation & Approvals', 'approvals'], ['Security & Users', null], ['Integrations & APIs', 'integrations'], ['Settings', 'settings'],
];
const ACCESS_DENIED = 'You do not have access to this';

async function getData<T>(req: APIRequestContext, path: string): Promise<T> {
  const res = await req.get(path);
  expect(res.status(), `GET ${path}`).toBe(200);
  return ((await res.json()) as { data: T }).data;
}

/** The sidebar shows exactly the modules the role may view. */
async function expectSidebar(page: Page, role: Role) {
  const nav = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('navigation', { name: 'Main' });
  await expect(nav.getByRole('link', { name: 'Dashboard', exact: true })).toBeVisible();
  const shown: string[] = [];
  for (const [label] of MODULES) {
    const link = nav.getByRole('link', { name: label, exact: true });
    if ((await link.count()) > 0) shown.push(label);
  }
  const expected = MODULES.filter(([, r]) => !r || can(role, r, 'view')).map(([l]) => l);
  expect(shown, `sidebar modules for ${role}`).toEqual(expected);
}

/** The permission grid on the Security page matches the backend matrix cell by cell. */
async function expectPermissionGrid(page: Page, role: Role) {
  await page.goto('/security');
  const roleLabel = { admin: 'Admin', accountant: 'Accountant', staff: 'Staff', viewer: 'Viewer' }[role];
  await expect(page.getByText(`My permissions · ${roleLabel}`)).toBeVisible();
  const grid = page.getByRole('table', { name: 'My permissions by area and action' });
  const rows = await grid.locator('tbody tr').evaluateAll((trs) =>
    trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => (td.textContent.includes('Not allowed') ? '-' : td.textContent.includes('Allowed') ? 'y' : '?')).join('')),
  );
  const expected = RESOURCES.map((r) => ALL.map((a) => (can(role, r, a) ? 'y' : '-')).join(''));
  expect(rows, `permission grid for ${role} (view create edit delete approve export per area)`).toEqual(expected);
  const me = await getData<{ role: string; permissions: Record<string, string[]> }>(page.request, '/api/v1/me');
  expect(me.role).toBe(role);
  for (const r of RESOURCES) expect(me.permissions[r] ?? [], `GET /me permissions for ${r}`).toEqual(MATRIX[role][r]);
}

async function expectDenied(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole('main').getByRole('alert').filter({ hasText: ACCESS_DENIED }), `${path} is refused`).toBeVisible();
}

/** A document waiting for approval in 9001 (read only): a draft invoice, else a draft bill, else a submitted expense. */
async function documentAwaitingApproval(req: APIRequestContext): Promise<{ path: string; number: string }> {
  const inv = await getData<{ id: string; invoiceNumber: string }[]>(req, '/api/v1/invoices?status=draft&pageSize=1');
  if (inv[0]) return { path: `/sales/invoices/${inv[0].id}`, number: inv[0].invoiceNumber };
  const bill = await getData<{ id: string; billNumber: string }[]>(req, '/api/v1/bills?status=draft&pageSize=1');
  if (bill[0]) return { path: `/purchases/bills/${bill[0].id}`, number: bill[0].billNumber };
  const exp = await getData<{ id: string; expenseNumber: string }[]>(req, '/api/v1/expenses?status=submitted&pageSize=1');
  if (exp[0]) return { path: `/expenses/${exp[0].id}`, number: exp[0].expenseNumber };
  throw new Error('Organisation 9001 has no draft invoice, draft bill or submitted expense to check the Approve action on (this read-only test creates none).');
}

const roleUse = (user: TestUser) => ({ storageState: authFile(user, '9001') });

test.describe('admin', () => {
  test.use(roleUse('admin'));
  test('sees every module, every permission, and can change settings', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/dashboard');
    await expectSidebar(page, 'admin');
    await expectPermissionGrid(page, 'admin');
    await page.goto('/settings/organisation');
    await expect(page.getByRole('button', { name: 'Save changes' })).toBeVisible();
    await page.goto('/settings/payment-terms');
    await expect(page.getByRole('button', { name: 'New payment term' }).first()).toBeVisible();
    await page.goto('/settings/lock-date');
    await expect(page.getByRole('button', { name: /^(Lock books|Change lock date)$/ })).toBeVisible();
    await page.goto('/integrations');
    await expect(page.getByRole('heading', { level: 1, name: 'Integrations & APIs' })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe('accountant', () => {
  test.use(roleUse('accountant'));
  test('sees the modules the matrix allows, may approve, and sees settings read-only', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/dashboard');
    await expectSidebar(page, 'accountant');
    await expectPermissionGrid(page, 'accountant');

    // Allowed: approve. The new-invoice form offers "Save and approve"; a waiting document offers Approve.
    await page.goto('/sales/invoices/new');
    await expect(page.getByRole('heading', { level: 1, name: 'New invoice' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save and approve' })).toBeVisible();
    const doc = await documentAwaitingApproval(page.request);
    await page.goto(doc.path);
    await expect(page.getByRole('heading', { level: 1, name: doc.number })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
    // Accounting approval also allows the transaction lock (not changed here).
    await page.goto('/settings/lock-date');
    await expect(page.getByRole('button', { name: /^(Lock books|Change lock date)$/ })).toBeVisible();

    // Not allowed: changing organisation settings. The pages say so and offer no save.
    await page.goto('/settings/organisation');
    await expect(page.getByText('Your role can view these settings but not change them.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save changes' })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Legal name' })).toBeDisabled();
    await page.goto('/settings/payment-terms');
    await expect(page.getByText('Your role can view payment terms but not change them.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'New payment term' })).toHaveCount(0);
    await page.goto('/settings/numbering');
    await expect(page.getByText('Your role can view numbering but not change it.')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Edit the .* series$/ })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test.describe('staff', () => {
  test.use(roleUse('staff'));
  test('has no Banking, Accounting, GST, Reports or Integrations (D-33), may record expenses, and may not approve', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/dashboard');
    await expectSidebar(page, 'staff');
    await expectPermissionGrid(page, 'staff');

    // Pages the role may not use show the no-permission state, and the backend refuses the data too.
    for (const path of ['/banking', '/banking/transfers/new', '/accounting/journals/new', '/reports', '/gst', '/integrations', '/security/audit-log', '/employees', '/employees/payroll']) await expectDenied(page, path);
    for (const api of ['/api/v1/bank-accounts', '/api/v1/journals', '/api/v1/audit-logs', '/api/v1/employees', '/api/v1/payroll-runs']) expect((await page.request.get(api)).status(), `GET ${api}`).toBe(403);

    // Allowed: record an expense.
    await page.goto('/expenses');
    await page.getByRole('link', { name: 'Record expense' }).click();
    await expect(page).toHaveURL(/\/expenses\/new$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Record expense' })).toBeVisible();

    // Not allowed: approving. The new-invoice form only saves drafts; a waiting document has no Approve.
    await page.goto('/sales/invoices/new');
    await expect(page.getByRole('button', { name: 'Save as draft' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Save and approve' })).toHaveCount(0);
    const doc = await documentAwaitingApproval(page.request);
    await page.goto(doc.path);
    await expect(page.getByRole('heading', { level: 1, name: doc.number })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    // Settings are view-only, and the lock date needs accounting approval.
    await page.goto('/settings/lock-date');
    await expect(page.getByText('Setting or clearing the lock date needs the accounting approval permission')).toBeVisible();
    await expect(page.getByRole('button', { name: /^(Lock books|Change lock date)$/ })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test.describe('viewer', () => {
  test.use(roleUse('viewer'));
  test('has no Settings or Integrations, may read records and reports, and cannot open any create page', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/dashboard');
    await expectSidebar(page, 'viewer');
    await expectPermissionGrid(page, 'viewer');

    for (const path of ['/sales/invoices/new', '/customers/new', '/expenses/new', '/accounting/journals/new', '/settings', '/settings/organisation', '/integrations', '/security/audit-log', '/employees', '/employees/payroll', '/projects/new']) await expectDenied(page, path);
    expect((await page.request.get('/api/v1/settings/organisation')).status()).toBe(403);
    // Employee records and pay are confidential even from read-only users.
    expect((await page.request.get('/api/v1/employees')).status()).toBe(403);
    expect((await page.request.get('/api/v1/payroll-runs')).status()).toBe(403);
    expect((await page.request.get('/api/v1/audit-logs')).status()).toBe(403);

    // Allowed: reading lists, records and reports, without any create action.
    await page.goto('/sales/invoices');
    await expect(page.getByRole('heading', { level: 1, name: 'Invoices' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New invoice' })).toHaveCount(0);
    const doc = await documentAwaitingApproval(page.request);
    await page.goto(doc.path);
    await expect(page.getByRole('heading', { level: 1, name: doc.number })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
    await page.goto('/reports/profit-and-loss');
    await expect(page.getByRole('heading', { level: 1, name: 'Profit and loss' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('Gross profit');
    // My preferences stay available to every role.
    await page.goto('/settings/preferences');
    await expect(page.getByRole('heading', { level: 1, name: 'My preferences' })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
