import { expect, test } from '@playwright/test';
import { signIn } from './support';

test('the API refuses requests without a session', async ({ request }) => {
  const res = await request.get('/api/v1/me');
  expect(res.status()).toBe(401);
  const body = (await res.json()) as { success?: boolean; data?: unknown };
  expect(body.data).toBeUndefined();
});

test('a visitor without a session is sent to sign in, then back to the page', async ({ page }) => {
  await signIn(page, '/sales/invoices');
  await expect(page).toHaveURL(/\/sales\/invoices$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Invoices' })).toBeVisible();
});

test('a user without a seat lands on the No access page', async ({ page }) => {
  await signIn(page, '/dashboard', 'noseat');
  await expect(page.getByRole('heading', { name: /No access/ })).toBeVisible();
});

test('a viewer sees no create actions and cannot open a create page', async ({ page }) => {
  await signIn(page, '/sales/invoices', 'viewer');
  await expect(page.getByRole('heading', { level: 1, name: 'Invoices' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New invoice' })).toHaveCount(0);
  await page.goto('/sales/invoices/new');
  await expect(page.getByText(/do not have access|don’t have access|not have permission/i)).toBeVisible();
});

test('signing out ends the session and hands over to the suite sign-out', async ({ page }) => {
  await signIn(page, '/dashboard');
  // The backend answers with the Correm Suite sign-out address; that external page is stubbed here.
  const appOrigin = new URL(page.url()).origin;
  await page.route((url) => url.origin !== appOrigin, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Suite sign-out (test stub)</h1>' }));
  await page.getByRole('button', { name: /^Account menu(:| for) Asha Admin/ }).click();
  const [logout] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/auth/logout')),
    page.getByRole('menuitem', { name: /sign out/i }).click(),
  ]);
  expect(logout.status()).toBe(200);
  // The browser leaves the app for the suite's sign-out page …
  await page.waitForURL((u) => u.origin !== appOrigin);
  await expect(page.getByRole('heading', { name: /Suite sign-out/ })).toBeVisible();
  // … and the session cookie no longer works.
  const me = await page.request.get(`${appOrigin}/api/v1/me`);
  expect(me.status()).toBe(401);
});
