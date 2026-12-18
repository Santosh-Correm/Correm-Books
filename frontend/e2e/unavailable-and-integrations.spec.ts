import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { authFile, trackErrors } from './support';

/**
 * "Not available yet" pages (honest, no dead buttons), the Integrations & APIs page (API reference only when
 * published, CSV entry points to real pages) and the Automation & Approvals queue. Read-only, organisation 9001.
 */
test.use({ storageState: authFile('admin', '9001') });

/** The document numbers on the first page of a list, and the list's total. */
async function numbersOf(req: APIRequestContext, path: string, key: 'expenseNumber' | 'invoiceNumber' | 'billNumber'): Promise<{ numbers: string[]; total: number }> {
  const res = await req.get(path);
  expect(res.status(), `GET ${path}`).toBe(200);
  const body = (await res.json()) as { data: Record<string, unknown>[]; meta: { total: number } };
  return { numbers: body.data.map((d) => String(d[key])), total: body.meta.total };
}

/** API calls that failed while a page was open (a missing endpoint would show up as 404 / 5xx). */
function trackApiFailures(page: Page) {
  const failures: string[] = [];
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/') && r.status() >= 400) failures.push(`${String(r.status())} ${r.request().method()} ${u.pathname}`);
  });
  return failures;
}

/**
 * Every link and button in the page's main area must lead somewhere real: a link has a real address and
 * opens a page that exists (not "Page not found", not a no-access page); a button must change the page
 * (navigate, or open a dialog or menu). Returns where each control led.
 */
async function expectNoDeadControls(page: Page, path: string) {
  const open = async () => {
    await page.goto(path);
    await expect(page.getByRole('main').getByRole('status').filter({ hasText: 'is not available yet' })).toBeVisible();
  };
  await open();
  const main = page.getByRole('main');
  const hrefs = await main.locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  for (const href of hrefs) {
    expect(href, `a link on ${path} has an address`).toBeTruthy();
    expect(href, `a link on ${path} is not a placeholder`).not.toMatch(/^(#|javascript:)/i);
  }
  const visited: string[] = [];
  for (let i = 0; i < hrefs.length; i++) {
    await open();
    const link = main.locator('a').nth(i);
    const name = (await link.innerText()).trim();
    await link.click();
    await expect(page, `"${name}" on ${path} navigates`).not.toHaveURL(new RegExp(`${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 }), `"${name}" on ${path} opens a real page`).not.toHaveText('Page not found');
    await expect(main.getByText('You do not have access to this'), `"${name}" on ${path} opens a page the user may use`).toHaveCount(0);
    visited.push(`${name} → ${new URL(page.url()).pathname}`);
  }
  await open();
  const buttons = main.getByRole('button');
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    await open();
    const button = main.getByRole('button').nth(i);
    const name = (await button.innerText()).trim();
    const before = page.url();
    await button.click();
    await expect
      .poll(async () => page.url() !== before || (await page.getByRole('dialog').or(page.getByRole('alertdialog')).or(page.getByRole('menu')).count()) > 0, { message: `button "${name}" on ${path} does something` })
      .toBe(true);
    visited.push(`button ${name}`);
  }
  return visited;
}

const UNAVAILABLE: { path: string; heading: string; feature: string; nav: string; leadsTo: string[] }[] = [
  { path: '/employees', heading: 'Employees & Payroll', feature: 'Payroll', nav: 'Employees & Payroll', leadsTo: ['/expenses'] },
  { path: '/projects', heading: 'Projects', feature: 'Projects and timesheets', nav: 'Projects', leadsTo: ['/expenses'] },
  { path: '/inventory/stock', heading: 'Stock & Warehouses', feature: 'Stock tracking', nav: 'Stock & Warehouses', leadsTo: ['/inventory/items'] },
  { path: '/gst/filing', heading: 'Returns & e-invoicing', feature: 'GST return filing and e-invoicing', nav: 'Returns & e-Invoicing', leadsTo: ['/gst'] },
  { path: '/sales/recurring-invoices', heading: 'Recurring invoices', feature: 'Recurring invoice profiles', nav: 'Recurring Invoices', leadsTo: ['/sales/invoices/new', '/sales/invoices'] },
  { path: '/purchases/recurring-bills', heading: 'Recurring bills', feature: 'Recurring bill profiles', nav: 'Recurring Bills', leadsTo: ['/purchases/bills/new', '/purchases/bills'] },
  { path: '/sales/delivery-challans', heading: 'Delivery challans', feature: 'Delivery challans', nav: 'Delivery Challans', leadsTo: ['/sales/orders'] },
  { path: '/purchases/returns', heading: 'Purchase returns', feature: 'Purchase returns', nav: 'Purchase Returns', leadsTo: ['/purchases/vendor-credits/new'] },
  { path: '/accounting/budgets', heading: 'Budgets', feature: 'Budgets', nav: 'Budgets', leadsTo: ['/accounting/trial-balance'] },
];

test.describe('not available yet pages', () => {
  for (const u of UNAVAILABLE) {
    test(`${u.heading}: explains the gap, is marked in the sidebar, and has no dead links or buttons`, async ({ page }) => {
      const errors = trackErrors(page);
      const failures = trackApiFailures(page);
      await page.goto(u.path);
      await expect(page.getByRole('heading', { level: 1, name: u.heading })).toBeVisible();
      const main = page.getByRole('main');
      const status = main.getByRole('status').filter({ hasText: `${u.feature} is not available yet` });
      await expect(status).toBeVisible();
      // A real explanation, not a bare "coming soon".
      expect((await status.innerText()).length).toBeGreaterThan(120);
      // No form controls that could suggest the feature works.
      await expect(main.locator('input, select, textarea')).toHaveCount(0);
      // The sidebar entry is marked "not available yet" and is the current page.
      const navLink = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('link', { name: `${u.nav} soon (not available yet)` });
      await expect(navLink).toBeVisible();
      await expect(navLink).toHaveAttribute('aria-current', 'page');
      // The suggested alternatives are offered with the explanation.
      for (const to of u.leadsTo) await expect(status.locator(`a[href="${to}"]`)).toHaveCount(1);

      const visited = await expectNoDeadControls(page, u.path);
      for (const to of u.leadsTo) expect(visited.some((v) => v.endsWith(`→ ${to}`)), `${to} reached from ${u.path}: ${visited.join(', ')}`).toBe(true);
      expect(failures).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  test('payroll is clearly switched off and never presented as working or compliant', async ({ page }) => {
    await page.goto('/employees');
    const main = page.getByRole('main');
    await expect(main).toContainText('Payroll is not available yet');
    await expect(main).toContainText('Payroll will stay switched off');
    await expect(main).toContainText('PF, ESI, professional tax, TDS on salary');
    await expect(main).toContainText('never shows payroll figures');
    const text = await main.innerText();
    expect(text).not.toMatch(/\bcompliant\b|\brun payroll\b|\bpayslip generated\b|₹/i);
    await expect(main.getByRole('button')).toHaveCount(0);
    await expect(main.getByRole('link')).toHaveCount(1);
  });
});

test.describe('integrations & APIs', () => {
  test('the API reference link appears exactly when the server publishes the OpenAPI document', async ({ page }) => {
    const errors = trackErrors(page);
    const head = await page.request.head('/api/docs/openapi.json');
    const published = head.status() === 200;
    await page.goto('/integrations');
    await expect(page.getByRole('heading', { level: 1, name: 'Integrations & APIs' })).toBeVisible();
    const link = page.getByRole('link', { name: /Open the OpenAPI document/ });
    if (published) {
      await expect(page.getByText('Published on this server')).toBeVisible();
      await expect(link).toHaveAttribute('href', '/api/docs/openapi.json');
      await expect(link).toHaveAttribute('target', '_blank');
      const doc = (await (await page.request.get('/api/docs/openapi.json')).json()) as { openapi?: string; paths?: Record<string, unknown> };
      expect(doc.openapi).toMatch(/^3\./);
      expect(Object.keys(doc.paths ?? {}).length).toBeGreaterThan(10);
    } else {
      await expect(page.getByText('Not published on this server')).toBeVisible();
      await expect(link).toHaveCount(0);
    }

    // The other case, by making the server answer the other way: the page follows the server.
    await page.route('**/api/docs/openapi.json', (route) => route.fulfill({ status: published ? 404 : 200, body: published ? '' : '{}', contentType: 'application/json' }));
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Integrations & APIs' })).toBeVisible();
    if (published) {
      await expect(page.getByText('Not published on this server')).toBeVisible();
      await expect(page.getByText('in development and test environments only')).toBeVisible();
      await expect(link).toHaveCount(0);
    } else {
      await expect(link).toBeVisible();
    }
    expect(errors.filter((e) => !e.includes('status of 404'))).toEqual([]);
  });

  test('CSV import and export entry points lead to real pages and real files; connectors are honest', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/integrations');
    const data = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Import and export data' }) });
    const row = (title: string) => data.getByRole('listitem').filter({ has: page.getByText(title, { exact: true }) });

    // Import: opens the list page, where "Import from CSV" opens the import dialog (nothing is imported here).
    for (const [title, path, plural] of [['Customers', '/customers', 'customers'], ['Vendors', '/vendors', 'vendors']] as const) {
      await page.goto('/integrations');
      await row(title).getByRole('link', { name: 'Import from CSV' }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await page.getByRole('button', { name: `More ${plural} actions` }).click();
      await page.getByRole('menuitem', { name: 'Import from CSV' }).click();
      const dialog = page.getByRole('dialog', { name: `Import ${plural}` });
      await expect(dialog).toBeVisible();
      await dialog.getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog).toBeHidden();
    }

    // Export: a real CSV file with a header row.
    for (const [title, api] of [['Customers', '/api/v1/customers/export'], ['Vendors', '/api/v1/vendors/export']] as const) {
      await page.goto('/integrations');
      const exportLink = row(title).getByRole('link', { name: 'Export as CSV' });
      await expect(exportLink).toHaveAttribute('href', api);
      const [download] = await Promise.all([page.waitForEvent('download'), exportLink.click()]);
      expect(download.suggestedFilename()).toMatch(/\.csv$/);
      const file = await download.path();
      const firstLine = readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/)[0] ?? '';
      expect(firstLine.split(',').length, `${title} CSV header: ${firstLine}`).toBeGreaterThan(3);
    }

    // Bank statements and reports lead to their modules.
    for (const [title, label, heading, path] of [['Bank statements', 'Open Banking', 'Banking', '/banking'], ['Reports', 'Open Reports', 'Reports', '/reports']] as const) {
      await page.goto('/integrations');
      await row(title).getByRole('link', { name: label }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    }

    // Connectors: their real status, and nothing to click that would pretend to connect.
    await page.goto('/integrations');
    const connectors = page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: 'Connectors' }) });
    await expect(connectors.getByRole('listitem')).toHaveCount(5);
    await expect(connectors.getByText('Not available yet')).toHaveCount(4);
    await expect(connectors.getByText('Managed by Correm Suite')).toHaveCount(1);
    await expect(connectors.getByRole('button')).toHaveCount(0);
    await expect(connectors.getByRole('link')).toHaveCount(0);
    await expect(connectors).toContainText('nothing is sent to or verified with the GST Network');
    // No placeholder links anywhere on the page.
    const hrefs = await page.getByRole('main').locator('a').evaluateAll((as) => as.map((a) => a.getAttribute('href') ?? ''));
    for (const h of hrefs) expect(h).not.toMatch(/^(#|javascript:|)$/i);
    expect(errors).toEqual([]);
  });
});

test.describe('automation & approvals', () => {
  test('the queues list the real documents waiting for action, and their links open those documents', async ({ page }) => {
    const errors = trackErrors(page);
    const failures = trackApiFailures(page);
    const [expenses, invoices, bills] = await Promise.all([
      numbersOf(page.request, '/api/v1/expenses?status=submitted&pageSize=5&sort=-expenseDate', 'expenseNumber'),
      numbersOf(page.request, '/api/v1/invoices?status=draft&pageSize=5&sort=-invoiceDate', 'invoiceNumber'),
      numbersOf(page.request, '/api/v1/bills?status=draft&pageSize=5&sort=-billDate', 'billNumber'),
    ]);
    const queues = [
      { tile: 'Expenses submitted', card: 'Expenses awaiting approval', total: expenses.total, numbers: expenses.numbers, list: '/expenses?status=submitted', empty: 'No expenses are waiting for approval' },
      { tile: 'Draft invoices', card: 'Draft invoices', total: invoices.total, numbers: invoices.numbers, list: '/sales/invoices?status=draft', empty: 'No draft invoices' },
      { tile: 'Draft bills', card: 'Draft bills', total: bills.total, numbers: bills.numbers, list: '/purchases/bills?status=draft', empty: 'No draft bills' },
    ];
    expect(queues.reduce((n, q) => n + q.total, 0), 'organisation 9001 has at least one document waiting for action (this test creates none)').toBeGreaterThan(0);

    await page.goto('/automation');
    await expect(page.getByRole('heading', { level: 1, name: 'Automation & Approvals' })).toBeVisible();
    const main = page.getByRole('main');
    for (const q of queues) {
      // The count tile matches the server and links to the filtered list.
      const tile = main.getByRole('link', { name: new RegExp(`^${q.tile}\\s*${String(q.total)}\\b`) });
      await expect(tile).toBeVisible();
      await expect(tile).toHaveAttribute('href', q.list);
      const card = main.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: q.card, exact: true }) });
      if (q.total === 0) {
        await expect(card.getByText(q.empty)).toBeVisible();
        await expect(card.getByRole('listitem')).toHaveCount(0);
      } else {
        await expect(card.getByRole('listitem')).toHaveCount(q.numbers.length);
        for (const n of q.numbers) await expect(card.getByRole('link', { name: n, exact: true })).toBeVisible();
        await expect(card.getByRole('link', { name: 'View all' })).toHaveAttribute('href', q.list);
      }
    }
    await expect(main.getByRole('status').filter({ hasText: 'Automation is not available yet' })).toBeVisible();

    // Each listed document opens; each "View all" opens the filtered list.
    for (const q of queues.filter((x) => x.total > 0)) {
      const number = q.numbers[0] ?? '';
      await page.goto('/automation');
      await main.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: q.card, exact: true }) }).getByRole('link', { name: number, exact: true }).click();
      await expect(page.getByRole('heading', { level: 1, name: number })).toBeVisible();
      await page.goto('/automation');
      await main.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: q.card, exact: true }) }).getByRole('link', { name: 'View all' }).click();
      await expect(page).toHaveURL(new RegExp(q.list.replace(/[?]/g, '\\?')));
      await expect(page.getByRole('table')).toContainText(number);
    }
    expect(failures).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('a role without approval rights sees the queues but is told it cannot approve', async ({ browser }) => {
    const ctx = await browser.newContext({ storageState: authFile('staff', '9001') });
    try {
      const page = await ctx.newPage();
      await page.goto('/automation');
      await expect(page.getByRole('heading', { level: 1, name: 'Automation & Approvals' })).toBeVisible();
      const main = page.getByRole('main');
      await expect(main).toContainText('Approving or rejecting expenses needs the expenses approval permission, which your role does not have.');
      await expect(main).toContainText('Approving invoices needs the sales approval permission, which your role does not have.');
      await expect(main).toContainText('Approving bills needs the purchases approval permission, which your role does not have.');
    } finally {
      await ctx.close();
    }
  });
});
