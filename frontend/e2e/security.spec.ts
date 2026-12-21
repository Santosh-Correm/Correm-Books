import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { authFile, signIn, trackErrors } from './support';

/**
 * Security & Users: my account, role and permissions, my sessions (remote sign-out of another session),
 * and the audit log with exact filters and the entry dialog.
 */

async function getData<T>(req: APIRequestContext, path: string): Promise<T> {
  const res = await req.get(path);
  expect(res.status(), `GET ${path}`).toBe(200);
  return ((await res.json()) as { data: T }).data;
}

type Me = { user: { name: string; email: string }; organisation: { id: string; name: string }; role: string; session: { id: string }; permissions: Record<string, string[]> };
type SessionRow = { id: string; current: boolean; userAgent: string | null };
type AuditRow = { id: string; action: string; entityType: string; entityId: string | null; actorType: string; actorName: string | null; metadata: Record<string, unknown> | null };

/** The sessions list, showing every session when there are more than the first ten. */
async function sessionsList(page: Page) {
  const list = page.getByRole('list', { name: 'Active sessions' });
  await expect(list).toBeVisible();
  const showAll = page.getByRole('button', { name: /^Show all \d+ sessions$/ });
  if (await showAll.isVisible()) await showAll.click();
  return list;
}

test.describe('my account, permissions and sessions', () => {
  test.use({ storageState: authFile('admin', '9002') });

  test('the security page shows my account, my role with every permission, and my sessions with this one marked', async ({ page }) => {
    const errors = trackErrors(page);
    const me = await getData<Me>(page.request, '/api/v1/me');
    await page.goto('/security');
    await expect(page.getByRole('heading', { level: 1, name: 'Security & Users' })).toBeVisible();
    const main = page.getByRole('main');
    await expect(main).toContainText(me.user.name);
    await expect(main).toContainText(me.user.email);
    await expect(main).toContainText('Beta Services (test organisation)');
    await expect(main).toContainText('Development sign-in');
    await expect(page.getByText('My permissions · Admin')).toBeVisible();

    // Admin: every action on every area is allowed (the matrix comes from GET /me).
    const matrix = page.getByRole('table', { name: 'My permissions by area and action' });
    // One row per permission area the backend reports (19 since employees and payroll), plus the header row.
    const areas = Object.keys(me.permissions).length;
    expect(areas).toBeGreaterThanOrEqual(19);
    await expect(matrix.getByRole('row')).toHaveCount(areas + 1);
    await expect(matrix.getByText('Not allowed')).toHaveCount(0);
    await expect(matrix.getByText('Allowed', { exact: true })).toHaveCount(areas * 6);
    for (const r of Object.values(me.permissions)) expect(r).toEqual(['view', 'create', 'edit', 'delete', 'approve', 'export']);

    // Sessions: the current one is first, marked, and cannot be signed out from the list.
    const list = await sessionsList(page);
    const current = list.getByRole('listitem').filter({ hasText: 'This session' });
    await expect(current).toHaveCount(1);
    await expect(list.getByRole('listitem').first()).toContainText('This session');
    await expect(current).toContainText('Use “Log out” in your account menu');
    await expect(current.getByRole('button')).toHaveCount(0);
    const api = await getData<SessionRow[]>(page.request, '/api/v1/sessions');
    expect(api.filter((s) => s.current).map((s) => s.id)).toEqual([me.session.id]);
    await expect(list.getByRole('listitem')).toHaveCount(api.length);

    // User management is not offered here (it lives in Correm Suite), and the page says so.
    await expect(main).toContainText('User and role management in CORREM BOOKS is not available yet');
    await page.getByRole('link', { name: 'Open the audit log' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('signing out another session of mine from the list ends that session (its next API call is refused)', async ({ page, browser }) => {
    test.setTimeout(150_000);
    const errors = trackErrors(page);
    const token = `E2E-Revoke-${String(Date.now())}`;
    // A separate browser with no stored sign-in (contexts otherwise inherit this file's storage state).
    const other = await browser.newContext({ storageState: { cookies: [], origins: [] }, userAgent: `Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 ${token} Firefox/128.0` });
    try {
      const op = await other.newPage();
      await test.step('sign in again in another browser', () => signIn(op, '/dashboard', 'admin', '9002'));
      const otherMe = await test.step('read the other session', () => getData<Me>(op.request, '/api/v1/me'));
      const mine = await test.step('read this session', () => getData<Me>(page.request, '/api/v1/me'));
      expect(otherMe.session.id).not.toBe(mine.session.id);

      await page.goto('/security');
      const list = await sessionsList(page);
      const row = list.getByRole('listitem').filter({ hasText: token });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('Firefox on Linux');
      await expect(row).not.toContainText('This session');
      await row.getByRole('button', { name: /^Sign out Firefox on Linux/ }).click();
      const confirm = page.getByRole('alertdialog', { name: 'Sign out this session?' });
      await expect(confirm).toContainText('will be signed out of Beta Services (test organisation) straight away');
      await confirm.getByRole('button', { name: 'Sign out session' }).click();
      await expect(confirm).toBeHidden();
      await expect(page.getByText('Session signed out')).toBeVisible();
      await expect(list.getByRole('listitem').filter({ hasText: token })).toHaveCount(0);

      // The other browser is signed out: its next API call is refused and the app sends it to sign in.
      expect((await op.request.get('/api/v1/me')).status()).toBe(401);
      await op.reload();
      await op.waitForURL((u) => u.pathname.startsWith('/dev/sign-in') || u.pathname === '/auth/error');
      // This browser's session is untouched.
      expect((await page.request.get('/api/v1/me')).status()).toBe(200);
      const after = await getData<SessionRow[]>(page.request, '/api/v1/sessions');
      expect(after.some((s) => s.id === otherMe.session.id)).toBe(false);

      // The audit log records the remote sign-out of that session.
      await page.goto(`/security/audit-log?entityType=session&entityId=${otherMe.session.id}`);
      const table = page.getByRole('table', { name: 'Audit log entries' });
      await expect(table.getByText('session.revoked', { exact: true })).toBeVisible();
      await expect(table.getByText('session.created', { exact: true })).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await other.close();
    }
  });
});

test.describe('audit log', () => {
  test.use({ storageState: authFile('admin', '9001') });

  test('lists entries newest first; filters match record type and action exactly; an entry opens with its details and record', async ({ page }) => {
    const errors = trackErrors(page);
    const listCalls: URL[] = [];
    page.on('request', (r) => { if (r.url().includes('/api/v1/audit-logs?')) listCalls.push(new URL(r.url())); });
    await page.goto('/security/audit-log');
    await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
    const table = page.getByRole('table', { name: 'Audit log entries' });
    await expect(table.locator('tbody time').nth(1)).toBeVisible();
    // Newest first.
    const times = await table.locator('tbody time').evaluateAll((els) => els.map((e) => e.getAttribute('datetime') ?? ''));
    expect(times.length).toBeGreaterThan(1);
    expect([...times].sort().reverse()).toEqual(times);

    // Exact filters: record type "invoice" and action "invoice.approved".
    const filters = page.getByRole('form', { name: 'Audit log filters' });
    // Both inputs offer suggestions (a datalist), so they are comboboxes; typed values are sent as they are.
    await filters.getByLabel('Record type', { exact: true }).fill('invoice');
    await filters.getByLabel('Action', { exact: true }).fill('invoice.approved');
    await filters.getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(/entityType=invoice/);
    await expect(page).toHaveURL(/action=invoice\.approved/);
    await expect.poll(() => listCalls.some((u) => u.searchParams.get('entityType') === 'invoice' && u.searchParams.get('action') === 'invoice.approved')).toBe(true);
    const expected = await getData<AuditRow[]>(page.request, '/api/v1/audit-logs?entityType=invoice&action=invoice.approved&pageSize=25');
    expect(expected.length, 'organisation 9001 has approved invoices in its audit log').toBeGreaterThan(0);
    const rows = table.locator('tbody tr');
    // Every row is an approved invoice: one action code each, all "invoice.approved", and an "invoice" record link.
    // Wait for the filtered rows themselves: the previous page stays on screen until they arrive, and it can
    // have the same number of rows.
    await expect.poll(() => rows.getByText(/^[a-z_]+\.[a-z_]+$/).allTextContents()).toEqual(expected.map(() => 'invoice.approved'));
    await expect(rows).toHaveCount(expected.length);
    await expect(rows.filter({ has: page.getByRole('link', { name: 'invoice', exact: true }) })).toHaveCount(expected.length);

    // A partial value matches nothing (exact matching), with a way back.
    await filters.getByLabel('Action', { exact: true }).fill('invoice.approv');
    await filters.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByText('No entries match')).toBeVisible();
    await expect(page.getByText('Record types and actions must match exactly')).toBeVisible();
    await page.getByRole('button', { name: 'Clear filters' }).first().click();
    await expect(page).not.toHaveURL(/action=/);
    await expect(table.locator('tbody tr').first()).toBeVisible();

    // A reversed date range is refused before anything is sent.
    await filters.getByLabel('From date').fill('2026-12-10');
    await filters.getByLabel('To date').fill('2026-12-01');
    await filters.getByRole('button', { name: 'Apply' }).click();
    await expect(filters.getByRole('alert')).toHaveText('The start date must be on or before the end date.');
    await expect(page).not.toHaveURL(/from=/);

    // Open one entry: actor, action, record link, metadata; "All changes to this record" filters by it.
    const first = expected.at(0);
    const entityId = first?.entityId ?? '';
    expect(entityId, 'the newest approved invoice entry names its invoice').toMatch(/\S/);
    await page.goto(`/security/audit-log?entityType=invoice&action=invoice.approved`);
    await table.locator('tbody tr').first().getByRole('button', { name: /^Details of Approved on / }).click();
    const dialog = page.getByRole('dialog', { name: 'Approved' });
    await expect(dialog).toBeVisible();
    // Who did it, as the server recorded it: a person, or the system (recurring invoices are approved on schedule).
    await expect(dialog).toContainText(first?.actorName ? `${first.actorName} (${first.actorType})` : (first?.actorType ?? ''));
    await expect(dialog).toContainText('invoice.approved');
    await expect(dialog).toContainText(entityId);
    const invoiceNumber = typeof first?.metadata?.invoiceNumber === 'string' ? first.metadata.invoiceNumber : '';
    expect(invoiceNumber).toMatch(/\S/);
    await expect(dialog).toContainText(invoiceNumber);
    await dialog.getByRole('button', { name: 'All changes to this record' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`entityId=${entityId}`));
    const forRecord = await getData<AuditRow[]>(page.request, `/api/v1/audit-logs?entityType=invoice&entityId=${entityId}&pageSize=25`);
    await expect(table.locator('tbody tr')).toHaveCount(forRecord.length);
    await expect(table.getByText(entityId).first()).toBeVisible();

    // The entry's "Open" link leads to the invoice itself.
    await table.locator('tbody tr').filter({ hasText: 'invoice.approved' }).first().getByRole('button', { name: /^Details of / }).click();
    await page.getByRole('dialog').getByRole('link', { name: 'Open' }).click();
    await expect(page).toHaveURL(new RegExp(`/sales/invoices/${entityId}$`));
    await expect(page.getByRole('heading', { level: 1, name: invoiceNumber })).toBeVisible();
    expect(errors).toEqual([]);
  });
});
