import { expect, test, type Page } from '@playwright/test';
import { authFile, expectAccessible, field, pickFromCombobox, settle, trackErrors } from './support';
import { createVendor, docAmount, esc, fillLine, heading, moreAction, savedDoc, stamp, statusBadge, summaryFact, toast, UUID } from './trade-support';

test.use({ storageState: authFile('admin', '9001') });

const BASE = '/purchases/recurring-bills';
const PRESETS = ['Week', '2 Weeks', 'Month', '2 Months', '3 Months', '6 Months', 'Year', '2 Years', '3 Years', 'Custom'];

/** "YYYY-MM-DD" plus `days`. */
function plusDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Opens the New form and fills the profile name and vendor (whose source of supply, 29, comes with it). */
async function startProfile(page: Page, profile: string, vendor: string) {
  await page.goto(`${BASE}/new`);
  await settle(page);
  await field(page, 'Profile name').fill(profile);
  await pickFromCombobox(page, /^Vendor/, vendor);
  await expect(field(page, 'Source of supply')).toHaveValue('29');
}

const billsTable = (page: Page) => page.getByRole('table', { name: 'Bills created by this profile' });

test('recurring bill: Zoho’s "Repeat every" presets, today’s Open bill, stop and resume, clone and delete (bills are kept)', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  const s = stamp();
  const vendor = `E2E Recurring Vendor ${s}`;
  const profile = `E2E Office rent ${s}`;
  await createVendor(page, vendor);

  await startProfile(page, profile, vendor);
  // "Repeat every": Zoho's presets plus Custom (every N weeks / months / years)
  const repeat = field(page, 'Repeat every');
  await expect(repeat.locator('option')).toHaveText(PRESETS);
  await expect(repeat).toHaveValue('month-1');
  await expect(page.getByText('Every month', { exact: true })).toBeVisible();
  await repeat.selectOption({ label: '3 Months' });
  await expect(page.getByText('Every 3 months', { exact: true })).toBeVisible();
  await expect(field(page, 'Every')).toHaveCount(0);
  await repeat.selectOption({ label: 'Custom' });
  await field(page, 'Every').fill('10');
  await field(page, 'Unit').selectOption({ label: 'Week(s)' });
  await expect(page.getByText('Every 10 weeks', { exact: true })).toBeVisible();
  await repeat.selectOption({ label: 'Month' });
  await expect(field(page, 'Every')).toHaveCount(0);

  // Defaults: starts today, never expires, bills created as Open (approved) as in Zoho for someone who may approve, the vendor's payment terms
  const today = await field(page, 'Start date').inputValue();
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByLabel('Never expires')).toBeChecked();
  await expect(field(page, 'End date')).toBeDisabled();
  await expect(page.getByRole('radio', { name: /^Open \(approved\)/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: /^Draft/ })).toBeEnabled();
  await expect(field(page, 'Payment terms').locator('option:checked')).toHaveText('Vendor’s default terms');
  await fillLine(page, 1, { description: 'Office rent', quantity: '1', rate: '25000' });
  await expectAccessible(page, 'new recurring bill');
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  // Saved: the bill for today is made right away, approved (Open) and numbered <profile number>/<date>
  const saved = await savedDoc(page, BASE);
  expect(saved.number).toBe(profile);
  await expect(toast(page, /was created for today \(open, approved\)/)).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Active');
  await expect(page.getByRole('main').getByText(/^Every month · next bill \d{1,2} \w{3} \d{4}$/)).toBeVisible();
  await expect(summaryFact(page, 'Repeats')).toHaveText('Every month');
  await expect(summaryFact(page, 'Create bills as')).toHaveText('Open (approved and posted)');
  await expect(page.getByText('Bills are created as Open (approved): each is posted to the books when it is created.')).toBeVisible();
  await expect(summaryFact(page, 'End date')).toHaveText('Never expires');
  await expect(summaryFact(page, 'Amount per bill')).toHaveText('₹25,000.00');
  const profileNumber = ((await summaryFact(page, 'Profile number').textContent()) ?? '').trim();
  expect(profileNumber).toMatch(/^RB-\d+$/);
  await expect(page.getByText('The vendor’s own bill number is not known in advance')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create due bills now' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Bills (1)' }).click();
  const billNumber = new RegExp(`^${esc(profileNumber)}/${today.replaceAll('-', '')}$`);
  await expect(billsTable(page).getByRole('row').nth(1).getByRole('cell')).toHaveText([/\d{4}$/, billNumber, 'By a person', 'Open', '₹25,000.00']);
  await expectAccessible(page, 'recurring bill detail');
  await billsTable(page).getByRole('link', { name: billNumber }).click();
  const bill = await savedDoc(page, '/purchases/bills');
  expect(bill.number).toMatch(billNumber);
  await expect(statusBadge(page)).toHaveText('Open');
  await expect(docAmount(page, 'Total')).toContainText('25,000.00');
  await page.goBack();
  await expect(heading(page)).toHaveText(profile);

  // Stop, then resume (missed dates are skipped; nothing is due today any more)
  await page.getByRole('button', { name: 'Stop', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Stop this recurring bill?' }).getByRole('button', { name: 'Stop' }).click();
  await expect(toast(page, 'Recurring bill stopped')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Stopped');
  await expect(summaryFact(page, 'Next bill')).toHaveText('Stopped');
  await expect(page.getByRole('main').getByText(/^Every month · stopped \(no bills until resumed\)$/)).toBeVisible();
  await page.getByRole('button', { name: 'Resume' }).click();
  await page.getByRole('alertdialog', { name: 'Resume this recurring bill?' }).getByRole('button', { name: 'Resume' }).click();
  await expect(toast(page, 'Recurring bill resumed')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Active');
  await expect(page.getByRole('tab', { name: 'Bills (1)' })).toBeVisible();

  // Clone: a new profile pre-filled from this one, named "(copy)" and starting today
  await moreAction(page, 'Clone');
  await page.waitForURL(new RegExp(`${esc(BASE)}/new\\?cloneFrom=${UUID}$`));
  await expect(field(page, 'Profile name')).toHaveValue(`${profile} (copy)`);
  await expect(field(page, 'Start date')).toHaveValue(today);
  await expect(field(page, 'Repeat every')).toHaveValue('month-1');
  await expect(page.getByRole('combobox', { name: /^Vendor/ })).toHaveText(vendor);
  await expect(page.getByLabel('Line 1 description')).toHaveValue('Office rent');
  await field(page, 'Repeat every').selectOption({ label: 'Year' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const clone = await savedDoc(page, BASE);
  expect(clone.number).toBe(`${profile} (copy)`);
  expect(clone.url).not.toBe(saved.url);
  await expect(summaryFact(page, 'Repeats')).toHaveText('Every year');
  const cloneNumber = ((await summaryFact(page, 'Profile number').textContent()) ?? '').trim();
  expect(cloneNumber).not.toBe(profileNumber);
  const cloneBill = `${cloneNumber}/${today.replaceAll('-', '')}`;
  await page.getByRole('tab', { name: 'Bills (1)' }).click();
  await expect(billsTable(page)).toContainText(cloneBill);

  // Deleting the clone keeps the bill it made
  await moreAction(page, 'Delete');
  const confirm = page.getByRole('alertdialog', { name: 'Delete this recurring bill?' });
  await expect(confirm).toContainText('Bills it already created are kept.');
  await confirm.getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL(new RegExp(`${esc(BASE)}$`));
  await expect(toast(page, 'Recurring bill deleted')).toBeVisible();
  await page.goto(`/purchases/bills?search=${encodeURIComponent(cloneBill)}`);
  await expect(page.getByRole('link', { name: cloneBill })).toBeVisible();

  // The list shows the profile with the same schedule wording
  await page.goto(`${BASE}?search=${encodeURIComponent(profile)}`);
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: profile, exact: true }) });
  await expect(row).toContainText(vendor);
  await expect(row).toContainText('Every month');
  await expect(row).toContainText('Active');
  await expect(row).toContainText('25,000.00');
  await expect(page.getByRole('link', { name: `${profile} (copy)` })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('recurring bill: a custom schedule starting later makes nothing yet; end date rules; editing maps presets and switches to drafts', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const s = stamp();
  const vendor = `E2E Custom Recurring Vendor ${s}`;
  const profile = `E2E Courier contract ${s}`;
  await createVendor(page, vendor);

  await startProfile(page, profile, vendor);
  const today = await field(page, 'Start date').inputValue();
  const start = plusDays(today, 1);
  await field(page, 'Repeat every').selectOption({ label: 'Custom' });
  await field(page, 'Every').fill('10');
  await field(page, 'Unit').selectOption({ label: 'Week(s)' });
  await field(page, 'Start date').fill(start);
  await page.getByLabel('Never expires').uncheck();
  await fillLine(page, 1, { description: 'Courier pickups', quantity: '4', rate: '750' });
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Enter the end date, or choose “Never expires”')).toBeVisible();
  await field(page, 'End date').fill(today);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Cannot be before the start date')).toBeVisible();
  await field(page, 'End date').fill(plusDays(start, 365));
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await savedDoc(page, BASE);
  await expect(toast(page, 'Recurring bill saved')).toBeVisible();
  await expect(statusBadge(page)).toHaveText('Active');
  await expect(summaryFact(page, 'Repeats')).toHaveText('Every 10 weeks');
  await expect(summaryFact(page, 'Last bill')).toHaveText('Not yet');
  await expect(summaryFact(page, 'End date')).not.toHaveText('Never expires');
  await expect(summaryFact(page, 'Amount per bill')).toHaveText('₹3,000.00');
  await expect(summaryFact(page, 'Create bills as')).toHaveText('Open (approved and posted)');
  await expect(page.getByRole('main').getByText(/^Every 10 weeks · next bill \d{1,2} \w{3} \d{4}$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create due bills now' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Bills (0)' }).click();
  await expect(page.getByText(/^No bills yet\. The first one is due on /)).toBeVisible();

  // Edit: the custom schedule comes back as Custom; a preset and "create as drafts" are saved
  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(heading(page)).toHaveText(`Edit ${profile}`);
  await expect(field(page, 'Repeat every')).toHaveValue('custom');
  await expect(field(page, 'Every')).toHaveValue('10');
  await expect(field(page, 'Unit')).toHaveValue('week');
  await expect(page.getByRole('radio', { name: /^Open \(approved\)/ })).toBeChecked();
  await field(page, 'Repeat every').selectOption({ label: '6 Months' });
  await page.getByRole('radio', { name: /^Draft/ }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await savedDoc(page, BASE);
  await expect(toast(page, 'Recurring bill updated')).toBeVisible();
  await expect(summaryFact(page, 'Repeats')).toHaveText('Every 6 months');
  await expect(summaryFact(page, 'Create bills as')).toHaveText('Drafts (review before approving)');
  await expect(page.getByText('Bills are created as Drafts: review and approve each one to post it.')).toBeVisible();
  const url = page.url();

  // Filtered list: active profiles
  await page.goto(`${BASE}?status=active&search=${encodeURIComponent(profile)}`);
  const row = page.getByRole('row').filter({ has: page.getByRole('link', { name: profile, exact: true }) });
  await expect(row).toContainText('Every 6 months');
  await expect(row).toContainText('Drafts');
  await page.goto(`${BASE}?status=stopped&search=${encodeURIComponent(profile)}`);
  await expect(page.getByText('No recurring bills match')).toBeVisible();

  // A viewer sees the profile but none of its actions
  const viewer = await browser.newContext({ storageState: authFile('viewer', '9001') });
  const vp = await viewer.newPage();
  await vp.goto(url);
  await expect(vp.getByRole('main').getByRole('heading', { level: 1 })).toHaveText(profile);
  await expect(vp.getByRole('main').getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(vp.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
  await expect(vp.getByRole('button', { name: 'More actions' })).toHaveCount(0);
  await vp.goto(BASE);
  await expect(vp.getByRole('link', { name: 'New recurring bill' })).toHaveCount(0);
  await viewer.close();
  expect(errors).toEqual([]);
});

test('recurring bill: without permission to approve bills, new profiles create drafts and Open is not offered', async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: authFile('staff', '9001') });
  const page = await ctx.newPage();
  const errors = trackErrors(page);
  await page.goto(`${BASE}/new`);
  await settle(page);
  const open = page.getByRole('radio', { name: /^Open \(approved\)/ });
  await expect(page.getByRole('radio', { name: /^Draft/ })).toBeChecked();
  await expect(open).toBeDisabled();
  await expect(open).not.toBeChecked();
  await expect(page.getByText('Not available to you: approving bills needs permission to approve purchases')).toBeVisible();
  await expectAccessible(page, 'new recurring bill without approve permission');
  await ctx.close();
  expect(errors).toEqual([]);
});
