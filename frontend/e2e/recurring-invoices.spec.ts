import { expect, test, type Page } from '@playwright/test';
import { authFile, field, pickFromCombobox, settle, signIn, trackErrors } from './support';
import { createCustomer, esc, fillLine, heading, moreAction, savedDoc, stamp, statusBadge, toast, UUID } from './trade-support';

test.use({ storageState: authFile('admin', '9001') });
// The stored state is reused while its session is alive (idle timeout 30 minutes); otherwise sign in again.
test.beforeEach(async ({ page }) => {
  if ((await page.request.get('/api/v1/me')).status() !== 200) await signIn(page, '/dashboard', 'admin', '9001');
});

const BASE = '/sales/recurring-invoices';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** "18 Dec 2026", the app's date format. */
const shown = (d: Date) => `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()] ?? ''} ${String(d.getFullYear())}`;
const inDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };

const invoicesTable = (page: Page) => page.getByRole('table', { name: 'Invoices created by this profile' });
const scheduleFact = (page: Page, label: string) =>
  page.getByRole('main').locator('aside dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${esc(label)}$`) }) }).locator('dd');

/** Opens the new profile form for the customer and waits for their place of supply (29). */
async function startProfile(page: Page, customer: string, profileName: string) {
  await page.goto(`${BASE}/new`);
  await settle(page);
  await field(page, 'Profile name').fill(profileName);
  await pickFromCombobox(page, /^Customer/, customer);
  await expect(field(page, 'Place of supply')).toHaveValue('29');
}

/** Waits for a saved profile's page and returns its URL. */
async function savedProfile(page: Page, profileName: string): Promise<string> {
  await page.waitForURL(new RegExp(`${esc(BASE)}/${UUID}$`));
  await expect(heading(page)).toHaveText(profileName);
  return page.url();
}

test('recurring invoice: "Every 3 months" from today makes its first invoice at once as a draft; stopped and resumed', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const customer = `E2E Recurring Customer ${stamp()}`;
  const profileName = `E2E Retainer ${stamp()}`;
  await createCustomer(page, customer);

  await startProfile(page, customer, profileName);
  // Zoho's defaults: every month, from today, never expires, created as drafts
  await expect(field(page, 'Repeat every')).toHaveValue('month-1');
  await expect(field(page, 'Start date')).toHaveValue(iso(new Date()));
  await expect(page.getByRole('checkbox', { name: 'Never expires' })).toBeChecked();
  await expect(field(page, 'End date')).toBeDisabled();
  await expect(page.getByRole('radio', { name: /^Draft/ })).toBeChecked();
  expect(await field(page, 'Repeat every').locator('option').allTextContents()).toEqual(['Week', '2 Weeks', 'Month', '2 Months', '3 Months', '6 Months', 'Year', '2 Years', '3 Years', 'Custom']);
  await field(page, 'Repeat every').selectOption({ label: '3 Months' });
  await expect(page.getByText('Every 3 months', { exact: true })).toBeVisible();
  await fillLine(page, 1, { description: 'Quarterly bookkeeping retainer', quantity: '1', rate: '18000' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  const url = await savedProfile(page, profileName);
  await expect(toast(page, 'Recurring invoice saved')).toContainText(/Invoice INV-\S+ was created for today \(draft\)/);
  await expect(statusBadge(page)).toHaveText('Active');
  const next = new Date(); next.setMonth(next.getMonth() + 3);
  if (new Date().getDate() <= 28) await expect(page.getByRole('main').getByText(`Every 3 months · next invoice ${shown(next)}`)).toBeVisible();
  else await expect(page.getByRole('main').getByText(/^Every 3 months · next invoice \d{1,2} \w{3} \d{4}$/)).toBeVisible();
  await expect(scheduleFact(page, 'Last invoice')).toHaveText(shown(new Date()));
  await expect(scheduleFact(page, 'End date')).toHaveText('Never expires');
  await expect(scheduleFact(page, 'Create invoices as')).toHaveText('Draft (review before sending)');
  await expect(scheduleFact(page, 'Amount per invoice')).toContainText('18,000.00');
  // Nothing more is due today
  await expect(page.getByRole('button', { name: 'Create due invoices now' })).toHaveCount(0);

  // The invoice it made: a draft dated today, linked from the profile
  await page.getByRole('tab', { name: 'Invoices (1)' }).click();
  const row = invoicesTable(page).getByRole('row').nth(1);
  await expect(row).toContainText(shown(new Date()));
  await expect(row).toContainText('Draft');
  await expect(row).toContainText('18,000.00');
  const invLink = row.getByRole('link', { name: /^INV-/ });
  const invNumber = ((await invLink.textContent()) ?? '').trim();
  await invLink.click();
  const inv = await savedDoc(page, '/sales/invoices');
  expect(inv.number).toBe(invNumber);
  await expect(statusBadge(page)).toHaveText('Draft');
  await expect(page.getByRole('table', { name: 'Line items' }).getByRole('row').nth(1)).toContainText('Quarterly bookkeeping retainer');

  // Stop, then resume: missed dates are skipped and nothing new is created today
  await page.goto(url);
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  const stop = page.getByRole('alertdialog', { name: 'Stop this recurring invoice?' });
  await expect(stop).toContainText('Invoices already created are not changed.');
  await stop.getByRole('button', { name: 'Stop' }).click();
  await expect(toast(page, 'Recurring invoice stopped')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Stopped');
  await expect(page.getByRole('main').getByText('Every 3 months · stopped (no invoices until resumed)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);

  await page.getByRole('button', { name: 'Resume' }).click();
  const resume = page.getByRole('alertdialog', { name: 'Resume this recurring invoice?' });
  await expect(resume).toContainText('dates missed while it was stopped are skipped');
  await resume.getByRole('button', { name: 'Resume' }).click();
  await expect(toast(page, 'Recurring invoice resumed')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Active');
  await expect(page.getByRole('tab', { name: 'Invoices (1)' })).toBeVisible();

  // The list uses the same wording
  await page.goto(`${BASE}?search=${encodeURIComponent(profileName)}`);
  const listRow = page.getByRole('row').filter({ has: page.getByRole('link', { name: profileName, exact: true }) });
  await expect(listRow).toContainText('Every 3 months');
  await expect(listRow).toContainText(customer);
  await expect(listRow).toContainText('Active');
  await expect(listRow).toContainText('18,000.00');
  await page.goto(`${BASE}?status=stopped&search=${encodeURIComponent(profileName)}`);
  await expect(page.getByText('No recurring invoices match')).toBeVisible();

  // History
  await page.goto(url);
  await page.getByRole('tab', { name: 'History' }).click();
  for (const step of ['Created', 'Invoice created', 'Stopped', 'Resumed']) await expect(page.getByRole('tabpanel').getByText(step, { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('recurring invoice: custom schedule, edited to a preset, cloned as "(copy)" that approves its invoice, deleted (invoices kept)', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const customer = `E2E Rent Customer ${stamp()}`;
  const profileName = `E2E Rent ${stamp()}`;
  await createCustomer(page, customer);
  const tomorrow = inDays(1);
  const end = inDays(120);

  await startProfile(page, customer, profileName);
  await field(page, 'Repeat every').selectOption('custom');
  await field(page, 'Every').fill('10');
  await field(page, 'Unit').selectOption('week');
  await expect(page.getByText('Every 10 weeks', { exact: true })).toBeVisible();
  // A start date in the past is refused
  await field(page, 'Start date').fill(iso(inDays(-1)));
  await page.getByRole('checkbox', { name: 'Never expires' }).uncheck();
  await field(page, 'End date').fill(iso(end));
  await page.getByRole('radio', { name: /^Approved/ }).check();
  await fillLine(page, 1, { description: 'Warehouse rent', quantity: '1', rate: '42500.75' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('The start date must be today or later.')).toBeVisible();
  await field(page, 'Start date').fill(iso(tomorrow));
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  const url = await savedProfile(page, profileName);
  await expect(statusBadge(page)).toHaveText('Active');
  await expect(page.getByRole('main').getByText(`Every 10 weeks · next invoice ${shown(tomorrow)}`)).toBeVisible();
  await expect(scheduleFact(page, 'End date')).toHaveText(shown(end));
  await expect(scheduleFact(page, 'Create invoices as')).toHaveText('Approved (posted automatically)');
  await expect(scheduleFact(page, 'Last invoice')).toHaveText('Not yet');
  await page.getByRole('tab', { name: 'Invoices (0)' }).click();
  await expect(page.getByText(`No invoices yet. The first one is due on ${shown(tomorrow)}.`)).toBeVisible();

  // Edit: the custom schedule comes back as Custom; change it to a preset
  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(field(page, 'Repeat every')).toHaveValue('custom');
  await expect(field(page, 'Every')).toHaveValue('10');
  await expect(field(page, 'Unit')).toHaveValue('week');
  await expect(page.getByRole('radio', { name: /^Approved/ })).toBeChecked();
  await field(page, 'Repeat every').selectOption({ label: '2 Weeks' });
  await expect(field(page, 'Every')).toHaveCount(0);
  await page.getByRole('button', { name: 'Save changes' }).click();
  await savedProfile(page, profileName);
  await expect(toast(page, 'Recurring invoice updated')).toBeVisible();
  await expect(page.getByRole('main').getByText(`Every 2 weeks · next invoice ${shown(tomorrow)}`)).toBeVisible();

  // Clone: "(copy)", starting today, same schedule, lines and "Approved"
  await moreAction(page, 'Clone');
  await page.waitForURL(new RegExp(`${esc(BASE)}/new\\?cloneFrom=`));
  await expect(page.getByText(`Copy of ${profileName}`)).toBeVisible();
  await expect(field(page, 'Profile name')).toHaveValue(`${profileName} (copy)`);
  await expect(field(page, 'Start date')).toHaveValue(iso(new Date()));
  await expect(field(page, 'Repeat every')).toHaveValue('week-2');
  await expect(field(page, 'End date')).toHaveValue(iso(end));
  await expect(page.getByRole('radio', { name: /^Approved/ })).toBeChecked();
  await expect(page.getByRole('combobox', { name: /^Customer/ })).toContainText(customer);
  await expect(page.getByLabel('Line 1 description')).toHaveValue('Warehouse rent');
  await expect(field(page, 'Place of supply')).toHaveValue('29');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // Starting today, the copy approves its first invoice at once
  await savedProfile(page, `${profileName} (copy)`);
  await expect(toast(page, 'Recurring invoice saved')).toContainText(/Invoice INV-\S+ was created for today \(approved\)/);
  await page.getByRole('tab', { name: 'Invoices (1)' }).click();
  const row = invoicesTable(page).getByRole('row').nth(1);
  await expect(row).toContainText('Approved');
  await expect(row).toContainText('42,500.75');
  const invHref = await row.getByRole('link', { name: /^INV-/ }).getAttribute('href');
  expect(invHref).toMatch(new RegExp(`^/sales/invoices/${UUID}$`));

  // Deleting the copy keeps the invoice it made
  await moreAction(page, 'Delete');
  const del = page.getByRole('alertdialog', { name: 'Delete this recurring invoice?' });
  await expect(del).toContainText('Invoices it already created are kept.');
  await del.getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL(new RegExp(`${esc(BASE)}$`));
  await expect(toast(page, 'Recurring invoice deleted')).toBeVisible();
  await page.goto(invHref ?? '');
  await expect(statusBadge(page)).toHaveText('Approved');
  await expect(page.getByRole('table', { name: 'Line items' }).getByRole('row').nth(1)).toContainText('Warehouse rent');

  // The original is untouched
  await page.goto(url);
  await expect(statusBadge(page)).toHaveText('Active');
  await expect(page.getByRole('tab', { name: 'Invoices (0)' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('recurring invoice: when approval fails the invoice stays a draft and the profile says why', async ({ page }) => {
  test.setTimeout(90_000);
  const errors = trackErrors(page);
  const customer = `E2E Tight Credit ${stamp()}`;
  const profileName = `E2E Over Limit ${stamp()}`;
  const res = await page.request.post('/api/v1/customers', { data: { displayName: customer, gstTreatment: 'consumer', placeOfSupply: '29', creditLimit: '100' }, headers: { 'X-App-Request': '1' } });
  expect(res.ok(), `customer → ${String(res.status())}`).toBe(true);

  await startProfile(page, customer, profileName);
  await page.getByRole('radio', { name: /^Approved/ }).check();
  await fillLine(page, 1, { description: 'Annual maintenance', quantity: '1', rate: '5000' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await savedProfile(page, profileName);
  await expect(toast(page, 'Recurring invoice saved')).toContainText(/\(draft\)/);

  const alert = page.getByRole('main').getByRole('alert').filter({ hasText: 'The last invoice needs attention' });
  await expect(alert).toContainText(/Invoice INV-\S+ was created as a draft: /);
  await page.getByRole('tab', { name: 'Invoices (1)' }).click();
  await expect(invoicesTable(page).getByRole('row').nth(1)).toContainText('Draft');

  // The list flags the profile
  await page.goto(`${BASE}?search=${encodeURIComponent(profileName)}`);
  const listRow = page.getByRole('row').filter({ has: page.getByRole('link', { name: profileName, exact: true }) });
  await expect(listRow.getByText('Needs attention: the last invoice could not be made or approved')).toBeAttached();
  expect(errors).toEqual([]);
});
