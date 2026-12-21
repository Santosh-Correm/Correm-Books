import { expect, test, type Locator, type Page } from '@playwright/test';
import { authFile, expectAccessible, settle, trackErrors } from './support';
import { esc, stamp, toast } from './trade-support';

test.use({ storageState: authFile('admin', '9001') });

/** A mutation through the API, as the app sends it (the CSRF guard needs the header). */
async function api<T>(page: Page, method: 'post' | 'put' | 'delete', url: string, data?: unknown): Promise<T> {
  const res = await page.request[method](url, { ...(data === undefined ? {} : { data }), headers: { 'X-App-Request': '1' } });
  expect(res.ok(), `${method.toUpperCase()} ${url} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return res.status() === 204 ? (undefined as T) : ((await res.json()) as { data: T }).data;
}
async function get<T>(page: Page, url: string): Promise<T> {
  const res = await page.request.get(url);
  expect(res.ok(), `GET ${url} → ${String(res.status())}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}

interface Settings { version: number; gstRegistered: boolean; compositionScheme: boolean; gstin: string | null; eInvoicingEnabled: boolean }
const settings = (page: Page) => get<Settings>(page, '/api/v1/settings/organisation');
const regularGst = (s: Settings) => s.gstRegistered && !s.compositionScheme && s.gstin !== null;
const labelIn = (scope: Locator | Page, name: string) => scope.getByLabel(new RegExp(`^\\s*${esc(name)}\\s*\\*?\\s*$`));

/** A structurally valid GSTIN (correct check character) for test data. */
function testGstin(state: string, pan: string): string {
  const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const body = `${state}${pan}1Z`;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = chars.indexOf(body[i] ?? '0') * ((i % 2) + 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return `${body}${chars[(36 - (sum % 36)) % 36] ?? '0'}`;
}

// An old period nobody else books into: a GSTR-3B record does not block documents, and it is undone at the end.
const OLD = { from: '2021-04-01', to: '2021-04-30', label: 'April 2021' };

test('GST returns list the periods of a year and open GSTR-1 and GSTR-3B with their sections, downloads and an honest note', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  await page.goto('/gst/returns');
  await expect(page.getByRole('heading', { level: 1, name: 'GST returns' })).toBeVisible();
  await expect(page.getByRole('note')).toContainText('not filed from CORREM BOOKS');
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' });
  await expect(sidebar.getByRole('link', { name: 'GST Returns', exact: true })).toHaveAttribute('aria-current', 'page');

  // Another financial year changes the address and the periods
  await page.getByLabel('Financial year').selectOption('2021');
  await expect(page).toHaveURL(/fy=2021/);
  const periods = page.getByRole('table', { name: 'GST return periods, financial year 2021-22' });
  await expect(periods).toBeVisible();
  await expect(periods.getByRole('rowheader', { name: /^April 2021|^Apr–Jun 2021/ })).toBeVisible();
  await expectAccessible(page, 'GST returns');

  // GSTR-1 of the first period: sections in tabs, the B2CL limit explained, per-section CSV
  await periods.getByRole('link', { name: /^GSTR-1 for (April 2021|Apr–Jun 2021)$/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /^GSTR-1 · / })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'GSTR-1 sections' })).toBeVisible();
  await page.getByRole('tab', { name: /^B2CL/ }).click();
  await expect(page.getByRole('main')).toContainText('Notification No. 12/2024');
  await expect(page.getByRole('link', { name: /^CSV of 5 — B2C large invoices$/ })).toHaveAttribute('href', /format=csv&section=b2cl/);
  await page.getByRole('tab', { name: 'HSN summary' }).click();
  await expect(page.getByRole('heading', { name: /HSN-wise summary$/ })).toBeVisible();
  await expect(page.getByText('Your record of filing this return on the GST portal.')).toBeVisible();
  await expectAccessible(page, 'GSTR-1');

  // GSTR-3B of the same period: tables and the reconciliation with the ledger
  await page.goto(`/gst/returns/gstr3b?from=${OLD.from}&to=${OLD.to}`);
  await expect(page.getByRole('heading', { level: 1, name: `GSTR-3B · ${OLD.label}` })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Table 3.1, outward and reverse-charge supplies' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Table 4, input tax credit' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Return figures against GST ledger movements' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveAttribute('href', /gstr3b\/export/);

  // A period that is not a month or quarter is refused by the server with an explanation
  await page.goto('/gst/returns/gstr1?from=2021-04-02&to=2021-04-30');
  await expect(page.getByText(/A return period is one calendar month/)).toBeVisible();
  await settle(page);
  expect(errors.filter((e) => !/status of 422/.test(e))).toEqual([]);
});

test('recording a GSTR-3B filing (entered manually, never verified) and undoing it', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const s = await settings(page);
  test.skip(!s.gstRegistered, 'organisation 9001 is not registered under GST in this environment');
  const existing = await get<{ filing: { id: string } | null }>(page, `/api/v1/gst/returns/gstr3b?from=${OLD.from}&to=${OLD.to}`);
  if (existing.filing) await api(page, 'delete', `/api/v1/gst/returns/filings/${existing.filing.id}`);
  try {
    await page.goto(`/gst/returns/gstr3b?from=${OLD.from}&to=${OLD.to}`);
    await expect(page.getByText('Not recorded as filed').first()).toBeVisible();
    await page.getByRole('button', { name: 'Record as filed' }).click();
    const dialog = page.getByRole('dialog', { name: `Record GSTR-3B for ${OLD.label} as filed` });
    await expect(dialog).toContainText('CORREM BOOKS does not file or verify returns');
    await labelIn(dialog, 'ARN').fill('AA27-BAD');
    await dialog.getByRole('button', { name: 'Record as filed' }).click();
    await expect(dialog.getByText('An ARN has 15 letters and digits, as shown on the GST portal')).toBeVisible();
    await labelIn(dialog, 'ARN').fill('aa2704210012345');
    await labelIn(dialog, 'Notes').fill(`E2E ${stamp()}`);
    await expectAccessible(page, 'record filing dialog');
    await dialog.getByRole('button', { name: 'Record as filed' }).click();
    await expect(toast(page, 'GSTR-3B recorded as filed')).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/Recorded as filed \d/).first()).toBeVisible();
    await expect(page.getByText('AA2704210012345')).toBeVisible();
    await expect(page.getByText(/entered manually, not verified with the GST portal/)).toBeVisible();

    // The periods list shows it
    await page.goto('/gst/returns?fy=2021');
    const row = page.getByRole('table', { name: 'GST return periods, financial year 2021-22' }).getByRole('row').filter({ hasText: OLD.label });
    await expect(row).toContainText('ARN AA2704210012345');

    // Undo (confirmed)
    await page.goto(`/gst/returns/gstr3b?from=${OLD.from}&to=${OLD.to}`);
    await page.getByRole('button', { name: 'Undo filing record' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Undo the filing record?' });
    await expect(confirm).toContainText('does not change anything on the GST portal');
    await confirm.getByRole('button', { name: 'Undo filing record' }).click();
    await expect(toast(page, 'Filing record removed')).toBeVisible();
    await expect(page.getByText('Not recorded as filed').first()).toBeVisible();
  } finally {
    const after = await get<{ filing: { id: string } | null }>(page, `/api/v1/gst/returns/gstr3b?from=${OLD.from}&to=${OLD.to}`);
    if (after.filing) await api(page, 'delete', `/api/v1/gst/returns/filings/${after.filing.id}`);
  }
  expect(errors).toEqual([]);
});

test('e-invoicing: JSON for the IRP, the IRN recorded by the user, the void guard and the recorded cancellation', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  const before = await settings(page);
  test.skip(!regularGst(before), 'organisation 9001 is not registered under the regular GST scheme in this environment');
  const s = stamp();
  const irn = Array.from({ length: 64 }, (_, i) => '0123456789abcdef'[(Number(s) * 7 + i * 13) % 16]).join('');
  let turnedOn = false;
  try {
    if (!before.eInvoicingEnabled) {
      await api(page, 'put', '/api/v1/settings/organisation', { version: before.version, eInvoicingEnabled: true });
      turnedOn = true;
    }
    const customer = await api<{ id: string }>(page, 'post', '/api/v1/customers', {
      displayName: `E2E IRN Customer ${s}`,
      gstTreatment: 'registered_business',
      gstin: testGstin('29', `AAAC${String.fromCharCode(65 + (Number(s) % 26))}${s.slice(-4).padStart(4, '0')}Q`),
      addresses: [{ kind: 'billing', line1: '1 MG Road', city: 'Bengaluru', stateCode: '29', postalCode: '560001', isDefault: true }],
    });
    const draft = await api<{ id: string; version: number; invoiceNumber: string }>(page, 'post', '/api/v1/invoices', {
      customerId: customer.id,
      lines: [{ description: 'E2E consulting', hsnSac: '998311', quantity: '1', rate: '1000' }],
    });
    const inv = await api<{ id: string; version: number; invoiceNumber: string }>(page, 'post', `/api/v1/invoices/${draft.id}/approve`, { version: draft.version });

    // The invoice shows the e-invoice panel
    await page.goto(`/sales/invoices/${inv.id}`);
    await expect(page.getByRole('heading', { name: 'e-Invoice', exact: true })).toBeVisible();
    await expect(page.getByText('No IRN recorded')).toBeVisible();
    await page.getByRole('button', { name: 'Prepare e-invoice JSON' }).click();
    const json = page.getByRole('dialog', { name: `e-Invoice JSON for ${inv.invoiceNumber}` });
    await json.getByText('Show the JSON').click();
    await expect(json.getByLabel('e-Invoice JSON')).toContainText('"Version": "1.1"');
    await expect(json.getByRole('link', { name: 'Download JSON' })).toHaveAttribute('href', new RegExp(`/documents/invoice/${inv.id}/json\\?format=file$`));
    await expectAccessible(page, 'e-invoice JSON dialog');
    await json.getByRole('button', { name: 'Close' }).click();

    // Record the IRN as the IRP showed it
    await page.getByRole('button', { name: 'Record IRN' }).click();
    const rec = page.getByRole('dialog', { name: `Record IRN for ${inv.invoiceNumber}` });
    await labelIn(rec, 'IRN').fill('not-an-irn');
    await rec.getByRole('button', { name: 'Record IRN' }).click();
    await expect(rec.getByText(/An IRN has 64 characters/)).toBeVisible();
    await labelIn(rec, 'IRN').fill(irn.toUpperCase());
    await labelIn(rec, 'Acknowledgement number').fill('112610012345678');
    const now = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 16);
    await labelIn(rec, 'Acknowledgement date').fill(now);
    await expectAccessible(page, 'record IRN dialog');
    await rec.getByRole('button', { name: 'Record IRN' }).click();
    await expect(toast(page, 'IRN recorded')).toBeVisible();
    await expect(page.getByText(irn)).toBeVisible();
    await expect(page.getByText(/entered manually, not verified with the Invoice Registration Portal/)).toBeVisible();

    // While the IRN is active the invoice cannot be voided
    const voidRes = await page.request.post(`/api/v1/invoices/${inv.id}/void`, { data: { reason: 'E2E void' }, headers: { 'X-App-Request': '1' } });
    expect(voidRes.status()).toBe(422);
    expect(await voidRes.text()).toContain('e_invoice_active');

    // The e-invoices page lists it under "IRN recorded"
    await page.goto('/gst/e-invoices?tab=active');
    await expect(page.getByRole('heading', { level: 1, name: 'e-Invoices' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('Not connected to the IRP');
    const recorded = page.getByRole('table', { name: 'Recorded IRNs' });
    await expect(recorded.getByRole('row').filter({ hasText: inv.invoiceNumber })).toBeVisible();
    await expectAccessible(page, 'e-invoices');

    // Record the cancellation made on the IRP
    await recorded.getByRole('button', { name: `Record cancellation for ${inv.invoiceNumber}` }).click();
    const cancel = page.getByRole('dialog', { name: `Record IRN cancellation for ${inv.invoiceNumber}` });
    await expect(cancel).toContainText('within 24 hours');
    await labelIn(cancel, 'Remarks').fill('E2E wrong rate');
    await cancel.getByRole('button', { name: 'Record cancellation' }).click();
    await expect(toast(page, 'IRN cancellation recorded')).toBeVisible();
    await page.getByRole('tab', { name: 'Cancelled' }).click();
    await expect(page.getByRole('table', { name: 'Recorded IRN cancellations' }).getByRole('row').filter({ hasText: inv.invoiceNumber })).toContainText('Data entry mistake');

    // Now the invoice can be voided
    await api(page, 'post', `/api/v1/invoices/${inv.id}/void`, { reason: 'E2E void after IRN cancellation' });
  } finally {
    if (turnedOn) {
      const now = await settings(page);
      await api(page, 'put', '/api/v1/settings/organisation', { version: now.version, eInvoicingEnabled: false });
    }
  }
  expect(errors.filter((e) => !/status of 422/.test(e))).toEqual([]);
});
