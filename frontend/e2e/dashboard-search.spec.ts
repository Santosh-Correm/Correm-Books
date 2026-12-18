import { expect, test, type Page } from '@playwright/test';
import { authFile, field, trackErrors } from './support';

/** Dashboard figures and links, and the global search (Ctrl+K), test organisation 9001. */
test.use({ storageState: authFile('admin', '9001') });

const uid = () => String(Date.now() % 1_000_000);
const MONEY = /^-?₹[\d,]+\.\d{2}$/;

/** A summary tile: one link whose text starts with its label. */
const tile = (page: Page, label: string) => page.getByRole('main').getByRole('link').filter({ hasText: new RegExp(`^${label}`) }).first();

async function openPalette(page: Page) {
  await page.keyboard.press('Control+K');
  const dialog = page.getByRole('dialog', { name: 'Search CORREM BOOKS' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('the dashboard tiles show figures from the backend and link to the right pages; Refresh reloads them', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening), Asha$/ })).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Alpha Traders (test organisation)');

  const tiles = [
    { label: 'Receivables', to: /\/reports\/receivables-ageing$/, heading: 'Receivables ageing' },
    { label: 'Payables', to: /\/reports\/payables-ageing$/, heading: 'Payables ageing' },
    { label: 'Cash and bank', to: /\/banking$/, heading: /Bank/ },
    { label: 'Revenue', to: /\/reports\/profit-and-loss$/, heading: 'Profit and loss' },
    { label: 'Expenses', to: /\/reports\/profit-and-loss$/, heading: 'Profit and loss' },
    { label: 'Net profit', to: /\/reports\/profit-and-loss$/, heading: 'Profit and loss' },
  ] as const;
  for (const t of tiles) {
    const link = tile(page, t.label);
    await expect(link).toBeVisible();
    // A figure, never "Unavailable" or a skeleton
    await expect(link.locator('span.text-2xl')).toHaveText(MONEY);
  }
  await expect(page.getByText('Unavailable')).toHaveCount(0);
  await expect(page.getByText('Could not load this')).toHaveCount(0);
  for (const s of ['Revenue vs expenses', 'Cash flow', 'Receivables ageing', 'Payables ageing', 'Overdue invoices', 'Bills to pay', 'Recent invoices', 'Recent activity', 'Quick actions']) {
    await expect(page.getByRole('main').getByText(s, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByText(/^Updated \d{1,2} \w{3} \d{4}, /)).toBeVisible();

  // Refresh re-runs the backend reports
  const reloaded = Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/v1/reports/receivables-ageing') && r.status() === 200),
    page.waitForResponse((r) => r.url().includes('/api/v1/reports/profit-and-loss') && r.status() === 200),
    page.waitForResponse((r) => r.url().includes('/api/v1/bank-accounts') && r.status() === 200),
  ]);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await reloaded;
  await expect(page.getByRole('button', { name: 'Refresh' })).toBeEnabled();
  await expect(tile(page, 'Receivables').locator('span.text-2xl')).toHaveText(MONEY);

  // Each tile opens its page
  for (const t of tiles) {
    await page.goto('/dashboard');
    await tile(page, t.label).click();
    await expect(page).toHaveURL(t.to);
    await expect(page.getByRole('heading', { level: 1, name: t.heading })).toBeVisible();
  }

  // Section links and quick actions
  await page.goto('/dashboard');
  await page.getByRole('link', { name: 'Cash flow statement' }).click();
  await expect(page).toHaveURL(/\/reports\/cash-flow$/);
  await page.goto('/dashboard');
  await page.getByRole('link', { name: 'All invoices' }).click();
  await expect(page).toHaveURL(/\/sales\/invoices$/);
  await page.goto('/dashboard');
  await page.getByRole('link', { name: 'Audit log' }).click();
  await expect(page).toHaveURL(/\/security\/audit-log$/);
  await page.goto('/dashboard');
  await page.getByRole('link', { name: 'New customer' }).click();
  await expect(page).toHaveURL(/\/customers\/new$/);
  await expect(page.getByRole('heading', { level: 1, name: 'New customer' })).toBeVisible();
  await page.goto('/dashboard');
  await page.getByRole('link', { name: 'View reports' }).click();
  await expect(page).toHaveURL(/\/reports$/);
  expect(errors).toEqual([]);
});

test('Ctrl+K finds a new customer and Enter opens it; a page name navigates; Escape closes', async ({ page }) => {
  const errors = trackErrors(page);
  const name = `E2E Search ${uid()}`;
  await page.goto('/customers/new');
  await field(page, 'Display name').fill(name);
  await field(page, 'GST treatment').selectOption('consumer');
  await field(page, 'Place of supply').selectOption('29');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  const customerUrl = page.url();

  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // A record
  let dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill(name);
  const hit = dialog.getByRole('option', { name: new RegExp(name) });
  await expect(hit).toBeVisible();
  await expect(dialog.getByRole('group', { name: 'Customers' })).toContainText(name);
  await expect(hit).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(customerUrl);
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

  // A page by name
  dialog = await openPalette(page);
  await expect(dialog.getByRole('combobox')).toHaveValue('');
  await dialog.getByRole('combobox').fill('Trial balance');
  await expect(dialog.getByRole('option', { name: /Accounting › Trial Balance/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/accounting\/trial-balance$/);
  await expect(page.getByRole('heading', { level: 1, name: /Trial balance/i })).toBeVisible();

  // Clicking a result works too
  dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill('Vendors');
  await dialog.getByRole('option', { name: /^Vendors/ }).first().click();
  await expect(page).toHaveURL(/\/vendors$/);

  // Nothing matches; Escape closes
  dialog = await openPalette(page);
  await dialog.getByRole('combobox').fill(`zzqx-no-such-thing-${uid()}`);
  await expect(dialog.getByText(/No pages or records match/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/vendors$/);
  expect(errors).toEqual([]);
});

test.describe('viewer', () => {
  test.use({ storageState: authFile('viewer', '9001') });

  test('a viewer sees the dashboard figures but no create quick actions, and search offers no forms', async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto('/dashboard');
    await expect(tile(page, 'Receivables').locator('span.text-2xl')).toHaveText(MONEY);
    await expect(page.getByRole('link', { name: 'View reports' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New invoice' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'New customer' })).toHaveCount(0);
    const dialog = await openPalette(page);
    await dialog.getByRole('combobox').fill('Settings');
    await expect(dialog.getByText(/No pages or records match/)).toBeVisible();
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
  });
});
