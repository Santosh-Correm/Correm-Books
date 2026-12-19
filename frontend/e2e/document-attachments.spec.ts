import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { authFile, expectAccessible, field, pickFromCombobox, settle, trackErrors } from './support';
import { createCustomer, createVendor, fillLine, savedDoc, stamp, statusBadge, toast } from './trade-support';

test.use({ storageState: authFile('admin', '9001') });

/** A 1×1 transparent PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
/** A 1×1 GIF: an image, but not a type an attachment may have. */
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
/** The smallest well-formed PDF header and trailer the backend recognises by its bytes. */
const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'latin1');
const REFUSED = 'Only PDF, PNG, JPEG, WebP, Excel (.xlsx), Word (.docx), CSV and plain-text files can be attached.';

/** A draft invoice for a new customer, opened on its Attachments tab. Returns its URL. */
async function invoiceOnAttachments(page: Page, label: string): Promise<string> {
  const name = `E2E ${label} ${stamp()}`;
  await createCustomer(page, name);
  await page.goto('/sales/invoices/new');
  await settle(page);
  await pickFromCombobox(page, /^Customer/, name);
  await expect(field(page, 'Place of supply')).toHaveValue('29');
  await fillLine(page, 1, { description: 'Site visit', quantity: '1', rate: '3000' });
  await page.getByRole('button', { name: 'Save as draft' }).click();
  const inv = await savedDoc(page, '/sales/invoices');
  await page.getByRole('tab', { name: 'Attachments' }).click();
  await expect(page.getByText('No files attached')).toBeVisible();
  return inv.url;
}

const attachInput = (page: Page) => page.getByLabel('Choose a file to attach');
const fileRow = (page: Page, fileName: string) => page.getByRole('tabpanel').getByRole('listitem').filter({ hasText: fileName });
/** Expected answers to refused uploads (the browser logs each 422 response as a console error). */
const unexpected = (errors: string[]) => errors.filter((e) => !/status of 422/.test(e));

test('an invoice takes a PNG: it is listed, downloads byte for byte, is not attached twice, and is removed', async ({ page }) => {
  const errors = trackErrors(page);
  await invoiceOnAttachments(page, 'Attach Customer');
  const fileName = `E2E receipt ${stamp()}.png`;

  await attachInput(page).setInputFiles({ name: fileName, mimeType: 'image/png', buffer: PNG });
  await expect(toast(page, 'File attached')).toContainText(fileName);
  const row = fileRow(page, fileName);
  await expect(row).toBeVisible();
  await expect(row).toContainText(`${String(PNG.length)} B`);
  await expect(page.getByText('No files attached')).toHaveCount(0);

  const [download] = await Promise.all([page.waitForEvent('download'), row.getByRole('link', { name: `Download ${fileName}` }).click()]);
  expect(download.suggestedFilename()).toBe(fileName);
  expect(readFileSync(await download.path())).toEqual(PNG);

  // The same bytes again are refused
  await attachInput(page).setInputFiles({ name: `copy of ${fileName}`, mimeType: 'image/png', buffer: PNG });
  await expect(toast(page, 'Could not attach the file')).toContainText('This file is already attached to the record.');
  await expect(page.getByRole('tabpanel').getByRole('listitem')).toHaveCount(1);

  await row.getByRole('button', { name: `Remove ${fileName}` }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Remove this file?' });
  await expect(confirm).toContainText(fileName);
  await confirm.getByRole('button', { name: 'Remove file' }).click();
  await expect(toast(page, 'File removed')).toBeVisible();
  await expect(page.getByText('No files attached')).toBeVisible();
  await expect(row).toHaveCount(0);
  expect(unexpected(errors)).toEqual([]);
});

test('attachments are typed by their bytes: a GIF or markup named .png is refused with a message; text named .png is kept as .txt', async ({ page }) => {
  const errors = trackErrors(page);
  await invoiceOnAttachments(page, 'Typing Customer');
  const s = stamp();

  await attachInput(page).setInputFiles({ name: `E2E photo ${s}.png`, mimeType: 'image/png', buffer: GIF });
  await expect(toast(page, 'Could not attach the file')).toContainText(REFUSED);
  await expect(page.getByText('No files attached')).toBeVisible();

  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  await attachInput(page).setInputFiles({ name: `E2E drawing ${s}.png`, mimeType: 'image/png', buffer: svg });
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Could not attach the file' })).toHaveCount(2);
  await expect(page.getByText('No files attached')).toBeVisible();

  // Plain text is an accepted type: it is stored under the extension of what it really is
  await attachInput(page).setInputFiles({ name: `E2E notes ${s}.png`, mimeType: 'image/png', buffer: Buffer.from('Delivery note: 3 boxes received in good order.\n') });
  await expect(toast(page, 'File attached')).toContainText(`E2E notes ${s}.txt`);
  await expect(fileRow(page, `E2E notes ${s}.txt`)).toBeVisible();
  await expect(fileRow(page, `E2E notes ${s}.png`)).toHaveCount(0);
  expect(unexpected(errors)).toEqual([]);
});

test('a bill takes a PDF and lets it go again', async ({ page }) => {
  const errors = trackErrors(page);
  const s = stamp();
  const name = `E2E Attach Vendor ${s}`;
  await createVendor(page, name);
  await page.goto('/purchases/bills/new');
  await settle(page);
  await pickFromCombobox(page, /^Vendor/, name);
  await expect(field(page, 'Source of supply')).toHaveValue('29');
  await field(page, 'Bill number').fill(`E2E-ATB-${s}`);
  await fillLine(page, 1, { description: 'Electricity', quantity: '1', rate: '4200' });
  await page.getByRole('button', { name: 'Save and approve' }).click();
  await savedDoc(page, '/purchases/bills');
  await expect(statusBadge(page)).toHaveText('Open');

  await page.getByRole('tab', { name: 'Attachments' }).click();
  const fileName = `E2E vendor bill ${s}.pdf`;
  await attachInput(page).setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: PDF });
  await expect(toast(page, 'File attached')).toContainText(fileName);
  const row = fileRow(page, fileName);
  const [download] = await Promise.all([page.waitForEvent('download'), row.getByRole('link', { name: `Download ${fileName}` }).click()]);
  expect(readFileSync(await download.path())).toEqual(PDF);
  await row.getByRole('button', { name: `Remove ${fileName}` }).click();
  await page.getByRole('alertdialog', { name: 'Remove this file?' }).getByRole('button', { name: 'Remove file' }).click();
  await expect(page.getByText('No files attached')).toBeVisible();
  expect(errors).toEqual([]);
});

/** A POST through the API with the header the app sends on every mutation (CSRF guard). */
async function apiPost<T>(page: Page, path: string, data: unknown): Promise<T> {
  const res = await page.request.post(`/api/v1${path}`, { data, headers: { 'X-App-Request': '1' } });
  expect(res.ok(), `POST ${path} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}

test('a delivery challan and a purchase return take files on their Attachments tab', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const s = stamp();
  const customerId = await createCustomer(page, `E2E Challan Attach ${s}`);
  const challan = await apiPost<{ id: string }>(page, '/delivery-challans', { customerId, challanType: 'job_work', lines: [{ description: 'Sample cartons', quantity: '2', rate: '100' }] });
  const vendorId = await createVendor(page, `E2E Return Attach ${s}`);
  const bill = await apiPost<{ id: string; version: number }>(page, '/bills', { vendorId, billNumber: `E2E-PRA-${s}`, lines: [{ description: 'Cartons', quantity: '5', rate: '100' }] });
  await apiPost(page, `/bills/${bill.id}/approve`, { version: bill.version });
  const returnable = ((await (await page.request.get(`/api/v1/bills/${bill.id}/returnable-quantities`)).json()) as { data: { lines: { billLineId: string }[] } }).data;
  const purchaseReturn = await apiPost<{ id: string }>(page, '/purchase-returns', { billId: bill.id, lines: [{ billLineId: returnable.lines[0]?.billLineId, quantity: '1' }] });

  for (const [url, label] of [[`/sales/delivery-challans/${challan.id}`, 'challan'], [`/purchases/returns/${purchaseReturn.id}`, 'purchase return']] as const) {
    await page.goto(url);
    await settle(page);
    await page.getByRole('tab', { name: 'Attachments' }).click();
    await expect(page.getByText('No files attached')).toBeVisible();
    const fileName = `E2E signed ${label} ${s}.pdf`;
    await attachInput(page).setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer: PDF });
    await expect(toast(page, 'File attached')).toContainText(fileName);
    const row = fileRow(page, fileName);
    await expect(row).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), row.getByRole('link', { name: `Download ${fileName}` }).click()]);
    expect(readFileSync(await download.path())).toEqual(PDF);
    await expectAccessible(page, `${label} attachments`);
    await row.getByRole('button', { name: `Remove ${fileName}` }).click();
    await page.getByRole('alertdialog', { name: 'Remove this file?' }).getByRole('button', { name: 'Remove file' }).click();
    await expect(toast(page, 'File removed')).toBeVisible();
    await expect(page.getByText('No files attached')).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test.describe('a viewer', () => {
  test.use({ storageState: authFile('viewer', '9001') });

  test('sees and downloads an invoice attachment but cannot attach or remove files', async ({ page, browser }) => {
    const errors = trackErrors(page);
    const admin = await browser.newContext({ storageState: authFile('admin', '9001') });
    const ap = await admin.newPage();
    const url = await invoiceOnAttachments(ap, 'Viewer Attach Customer');
    const fileName = `E2E signed copy ${stamp()}.png`;
    await attachInput(ap).setInputFiles({ name: fileName, mimeType: 'image/png', buffer: PNG });
    await expect(fileRow(ap, fileName)).toBeVisible();
    await admin.close();

    await page.goto(url);
    await page.getByRole('tab', { name: 'Attachments' }).click();
    const row = fileRow(page, fileName);
    await expect(row).toBeVisible();
    await expect(page.getByRole('button', { name: 'Attach file' })).toHaveCount(0);
    await expect(attachInput(page)).toHaveCount(0);
    await expect(row.getByRole('button', { name: `Remove ${fileName}` })).toHaveCount(0);
    const [download] = await Promise.all([page.waitForEvent('download'), row.getByRole('link', { name: `Download ${fileName}` }).click()]);
    expect(readFileSync(await download.path())).toEqual(PNG);
    expect(errors).toEqual([]);
  });
});
