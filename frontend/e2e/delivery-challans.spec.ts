import { expect, test, type Page } from '@playwright/test';
import { authFile, field, pickFromCombobox, settle, signIn, trackErrors } from './support';
import { createCustomer, docAmount, esc, fillLine, moreAction, moreActionLabels, savedDoc, stamp, statusBadge, summaryFact, toast } from './trade-support';

test.use({ storageState: authFile('admin', '9001') });
// The stored state is reused while its session is alive (idle timeout 30 minutes); otherwise sign in again.
test.beforeEach(async ({ page }) => {
  if ((await page.request.get('/api/v1/me')).status() !== 200) await signIn(page, '/dashboard', 'admin', '9001');
});

const BASE = '/sales/delivery-challans';
const iso = (d: Date) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n: number) => iso(new Date(Date.now() - n * 86_400_000));

/** Opens a new challan for the customer (their place of supply, 29, is filled in) and picks the challan type. */
async function startChallan(page: Page, customer: string, type: string) {
  await page.goto(`${BASE}/new`);
  await settle(page);
  await pickFromCombobox(page, /^Customer/, customer);
  await expect(field(page, 'Place of supply')).toHaveValue('29');
  await field(page, 'Challan type').selectOption(type);
}

test('delivery challan: opened, delivered, converted back to open, printed with its type, then converted into a draft invoice', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const name = `E2E Challan Customer ${stamp()}`;
  await createCustomer(page, name);

  // The type is required
  await page.goto(`${BASE}/new`);
  await settle(page);
  await pickFromCombobox(page, /^Customer/, name);
  await expect(field(page, 'Place of supply')).toHaveValue('29');
  await fillLine(page, 1, { description: 'Moulds sent for job work', quantity: '3', rate: '1500' });
  await page.getByRole('button', { name: 'Save and mark as open' }).click();
  await expect(page.getByText('Choose the challan type.')).toBeVisible();
  await field(page, 'Challan type').selectOption('job_work');
  await page.getByRole('button', { name: 'Save and mark as open' }).click();
  const dc = await savedDoc(page, BASE);
  expect(dc.number).toMatch(/^DC-/);
  await expect(statusBadge(page)).toHaveText('Open');
  await expect(docAmount(page, 'Total')).toContainText('4,500.00');
  await expect(summaryFact(page, 'Challan type')).toHaveText('Job work');
  await expect(summaryFact(page, 'Invoicing')).toHaveText('Not invoiced');
  await expect(summaryFact(page, 'Marked open')).toHaveText(/\d{4}/);
  // Nothing is posted: no journal, and the page says so
  await expect(page.getByText('No accounting entries')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Journal' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Mark as delivered' }).click();
  await expect(statusBadge(page)).toHaveText('Delivered');
  await expect(summaryFact(page, 'Delivered')).toHaveText(/\d{4}/);

  // Zoho's "Convert to Open" undoes the delivery
  await moreAction(page, 'Convert to open');
  await expect(toast(page, 'Challan converted to open')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Open');
  await expect(summaryFact(page, 'Delivered')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark as delivered' })).toBeVisible();

  // Print: the "DELIVERY CHALLAN" document with its type, without the app controls
  await page.evaluate(() => {
    const w = window as unknown as { printed: number; print: () => void };
    w.printed = 0;
    w.print = () => { w.printed += 1; };
  });
  await page.getByRole('button', { name: 'Print' }).click();
  expect(await page.evaluate(() => (window as unknown as { printed: number }).printed)).toBe(1);
  await page.emulateMedia({ media: 'print' });
  const article = page.getByRole('article', { name: `DELIVERY CHALLAN ${dc.number}` });
  await expect(article).toBeVisible();
  await expect(article).toContainText('DELIVERY CHALLAN');
  await expect(article).toContainText('Deliver to');
  await expect(article.locator('dl').filter({ hasText: 'Challan type' })).toContainText('Job work');
  await expect(article).toContainText('Moulds sent for job work');
  await expect(page.getByText('No accounting entries')).toBeHidden();
  await expect(page.getByRole('tablist', { name: 'Delivery challan sections' })).toBeHidden();
  await page.emulateMedia({ media: 'screen' });
  await expect(page.getByRole('tablist', { name: 'Delivery challan sections' })).toBeVisible();

  // Convert into a draft invoice that carries the lines
  await page.getByRole('button', { name: 'Convert to invoice' }).click();
  const dialog = page.getByRole('dialog', { name: 'Convert to an invoice?' });
  await expect(dialog.getByLabel(/^Invoice date/)).toHaveValue(iso(new Date()));
  await dialog.getByRole('button', { name: 'Convert' }).click();
  const inv = await savedDoc(page, '/sales/invoices');
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(page.getByRole('table', { name: 'Line items' }).getByRole('row').nth(1)).toContainText('Moulds sent for job work');
  await expect(docAmount(page, 'Total')).toContainText('4,500.00');

  // The challan is now invoiced, links to the invoice, and can no longer be changed
  await page.goto(dc.url);
  await expect(statusBadge(page)).toHaveText('Invoiced');
  await expect(summaryFact(page, 'Invoicing')).toHaveText('Invoiced');
  await expect(page.getByRole('main').locator('aside').getByRole('link', { name: inv.number })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Convert to invoice' })).toHaveCount(0);
  await expect(page.getByRole('main').getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  expect(await moreActionLabels(page)).toEqual(['Clone']);

  // The list shows the derived status and the type, and filters on both
  await page.goto(`${BASE}?status=invoiced&docType=job_work`);
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: dc.number, exact: true }) });
  await expect(row).toContainText('Invoiced');
  await expect(row).toContainText('Job work');
  await expect(row).toContainText(name);
  // An invoiced challan is no longer "open", and its type is not "others"
  await page.goto(`${BASE}?status=open&search=${encodeURIComponent(dc.number)}`);
  await expect(page.getByText('No delivery challans match')).toBeVisible();
  await page.goto(`${BASE}?docType=others&search=${encodeURIComponent(dc.number)}`);
  await expect(page.getByText('No delivery challans match')).toBeVisible();
  await page.goto(`${BASE}?search=${encodeURIComponent(dc.number)}`);
  await expect(page.getByRole('link', { name: dc.number, exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('delivery challan: cloned as a new draft, returned, converted back to open, voided with a reason; drafts are deleted', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const name = `E2E Approval Customer ${stamp()}`;
  await createCustomer(page, name);

  await startChallan(page, name, 'supply_on_approval');
  await field(page, 'Challan date').fill(daysAgo(3));
  await field(page, 'Reference').fill('E2E-APPROVAL');
  await fillLine(page, 1, { description: 'Sample sarees on approval', quantity: '4', rate: '2250.50' });
  await page.getByRole('button', { name: 'Save as draft' }).click();
  const dc = await savedDoc(page, BASE);
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(page.getByRole('main').getByRole('link', { name: 'Edit', exact: true })).toBeVisible();
  await expect(summaryFact(page, 'Challan type')).toHaveText('Supply on approval');

  // Clone: same customer, type and lines; a new number, today's date, a draft
  await moreAction(page, 'Clone');
  await page.waitForURL(new RegExp(`${esc(BASE)}/new\\?cloneFrom=`));
  await expect(page.getByText(`Copy of ${dc.number}`)).toBeVisible();
  await expect(field(page, 'Challan number')).toHaveValue('');
  await expect(field(page, 'Challan date')).toHaveValue(iso(new Date()));
  await expect(field(page, 'Challan type')).toHaveValue('supply_on_approval');
  await expect(field(page, 'Reference')).toHaveValue('E2E-APPROVAL');
  await expect(page.getByRole('combobox', { name: /^Customer/ })).toContainText(name);
  await expect(page.getByLabel('Line 1 description')).toHaveValue('Sample sarees on approval');
  await expect(page.getByLabel('Line 1 rate')).toHaveValue('2250.5');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  const copy = await savedDoc(page, BASE);
  expect(copy.number).not.toBe(dc.number);
  expect(copy.url).not.toBe(dc.url);
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(docAmount(page, 'Total')).toContainText('9,002.00');

  // A draft is deleted outright
  await moreAction(page, 'Delete');
  const del = page.getByRole('dialog', { name: 'Delete this draft challan?' });
  await del.getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL(new RegExp(`${esc(BASE)}$`));
  await expect(toast(page, 'Draft challan deleted')).toBeVisible();

  // The original: open → returned → open → void (with a reason)
  await page.goto(dc.url);
  await page.getByRole('button', { name: 'Mark as open' }).click();
  await expect(statusBadge(page)).toHaveText('Open');
  await moreAction(page, 'Mark as returned');
  const ret = page.getByRole('dialog', { name: 'Mark the goods as returned?' });
  await ret.getByRole('button', { name: 'Mark as returned' }).click();
  await expect(statusBadge(page)).toHaveText('Returned');
  await expect(summaryFact(page, 'Returned')).toHaveText(/\d{4}/);
  await expect(page.getByRole('button', { name: 'Convert to invoice' })).toHaveCount(0);
  const labels = await moreActionLabels(page);
  expect(labels).toContain('Convert to open');
  expect(labels).not.toContain('Void');

  await moreAction(page, 'Convert to open');
  await expect(statusBadge(page)).toHaveText('Open');
  await expect(summaryFact(page, 'Returned')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Convert to invoice' })).toBeVisible();

  await moreAction(page, 'Void');
  const voidDialog = page.getByRole('dialog', { name: 'Void this challan?' });
  await expect(voidDialog.getByRole('button', { name: 'Void challan' })).toBeDisabled();
  await voidDialog.getByLabel(/^Reason/).fill('E2E: customer cancelled the approval');
  await voidDialog.getByRole('button', { name: 'Void challan' }).click();
  await expect(statusBadge(page)).toHaveText('Void');
  await expect(summaryFact(page, 'Void reason')).toHaveText('E2E: customer cancelled the approval');
  await expect(page.getByRole('button', { name: 'Convert to invoice' })).toHaveCount(0);
  expect(await moreActionLabels(page)).toEqual(['Clone']);

  // The History tab records each step
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByRole('tabpanel')).toContainText(/voided/i);
  expect(errors).toEqual([]);
});
