import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Helpers for the Sales and Purchases document specs (sales-documents, purchase-documents,
 * document-attachments). Parties are made through the API: contacts are not under test there.
 */

export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A short unique suffix for record names (always together with "E2E"). */
export const stamp = () => String(Date.now() % 1_000_000);
export const UUID = '[0-9a-f-]{36}';

async function createParty(page: Page, url: string, data: Record<string, unknown>): Promise<string> {
  // The backend requires this header on every mutation (CSRF guard), as the app's API client sends it.
  const res = await page.request.post(url, { data, headers: { 'X-App-Request': '1' } });
  expect(res.ok(), `${url} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return ((await res.json()) as { data: { id: string } }).data.id;
}

/** A consumer customer in Karnataka (test organisation 9001 is not GST-registered, so no GST is charged). */
export const createCustomer = (page: Page, name: string) => createParty(page, '/api/v1/customers', { displayName: name, gstTreatment: 'consumer', placeOfSupply: '29' });
/** An unregistered vendor in Karnataka (it cannot charge GST). */
export const createVendor = (page: Page, name: string) => createParty(page, '/api/v1/vendors', { displayName: name, gstTreatment: 'unregistered_business', sourceOfSupply: '29' });

/** The status badge beside a document's heading. */
export const statusBadge = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 }).locator('xpath=following-sibling::span[1]');
export const heading = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 });

/** Waits for a saved document's page under `base` and returns its URL and number. */
export async function savedDoc(page: Page, base: string): Promise<{ url: string; number: string }> {
  await page.waitForURL(new RegExp(`${esc(base)}/${UUID}$`));
  // The router keeps showing the previous page while the next one loads: wait for this kind's own page
  // (its breadcrumb leads back to `base`), showing a saved record (a status badge; forms have none).
  await expect(page.getByRole('main').getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link').first()).toHaveAttribute('href', base);
  await expect(statusBadge(page)).toBeVisible();
  const number = ((await heading(page).textContent()) ?? '').trim();
  expect(number).not.toBe('');
  return { url: page.url(), number };
}

/** Fills one line of the line editor. */
export async function fillLine(page: Page, n: number, line: { description: string; quantity: string; rate: string }) {
  if (n > 1 && !(await page.getByLabel(`Line ${String(n)} description`).isVisible())) await page.getByRole('button', { name: 'Add line' }).click();
  await page.getByLabel(`Line ${String(n)} description`).fill(line.description);
  await page.getByLabel(`Line ${String(n)} quantity`).fill(line.quantity);
  await page.getByLabel(`Line ${String(n)} rate`).fill(line.rate);
}

/** Runs an action from the document's "More actions" menu. */
export async function moreAction(page: Page, name: string) {
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

/** The labels of the actions offered in the "More actions" menu (the menu is closed again). */
export async function moreActionLabels(page: Page): Promise<string[]> {
  await page.getByRole('button', { name: 'More actions' }).click();
  const items = await page.getByRole('menuitem').allTextContents();
  await page.keyboard.press('Escape');
  return items.map((s) => s.trim());
}

/** A row of the totals / settlement list printed on the document (Total, Balance due, Credits applied …). */
export const docAmount = (page: Page, label: string): Locator =>
  page.getByRole('article').locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${esc(label)}$`) }) });

/** A fact in the Summary card beside the document (Approved, Void reason, Invoicing …). */
export const summaryFact = (page: Page, label: string): Locator =>
  page.getByRole('main').locator('aside dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${esc(label)}$`) }) }).locator('dd');

/** Cells of order line `n` in the order's fulfilment table (# · item · ordered · on documents · approved · remaining). */
export const fulfilmentCells = (page: Page, n = 1) => page.getByRole('table', { name: 'Order fulfilment by line' }).getByRole('row').nth(n).getByRole('cell');

/** Picks the first account offered by an account combobox. */
export async function pickFirstAccount(page: Page, name: RegExp) {
  await page.getByRole('combobox', { name }).click();
  await page.getByRole('listbox').getByRole('option').first().click();
  await expect(page.getByRole('combobox', { name })).not.toHaveText(/Choose an account|Select an account/);
}

/** A toast message (sonner). */
export const toast = (page: Page, text: string | RegExp) => page.locator('[data-sonner-toast]').filter({ hasText: text }).first();
