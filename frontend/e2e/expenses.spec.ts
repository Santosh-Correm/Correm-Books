import { expect, test, type Locator, type Page } from '@playwright/test';
import { authFile, field, pickFromCombobox, settle, trackErrors } from './support';

test.use({ storageState: authFile('admin', '9001') });

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newStamp = () => String(Date.now() % 1_000_000).padStart(6, '0');
const labelIn = (scope: Locator, name: string) => scope.getByLabel(new RegExp(`^\\s*${esc(name)}\\s*\\*?\\s*$`));
const headerOf = (page: Page) => page.getByRole('heading', { level: 1 }).locator('xpath=..');
/** Ledger entries shown on the expense's Journal tab. */
const journalTables = (page: Page) => page.getByRole('tabpanel').getByRole('table', { name: /^Lines of journal entry / });
/** A 1×1 PNG receipt. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

interface Draft {
  reference: string;
  category: string;
  description: string;
  amount: string;
  paidBy: { company: string } | { employee: string };
}

/** Fills the "Record expense" form and saves it (as draft, or submitted). Returns the expense number. */
async function recordExpense(page: Page, d: Draft, action: 'Save as draft' | 'Save and submit'): Promise<string> {
  await page.goto('/expenses/new');
  await settle(page);
  await field(page, 'Reference').fill(d.reference);
  if ('company' in d.paidBy) {
    await expect(page.getByLabel('The company (bank, cash or card)')).toBeChecked();
    await pickFromCombobox(page, /^Paid through/, d.paidBy.company);
  } else {
    await page.getByLabel('An employee (to be reimbursed)').check();
    await field(page, 'Employee name').fill(d.paidBy.employee);
  }
  await pickFromCombobox(page, /^Line 1 category/, d.category);
  await page.getByLabel('Line 1 description').fill(d.description);
  await page.getByLabel('Line 1 amount in rupees').fill(d.amount);
  await page.getByRole('button', { name: action }).click();
  await page.waitForURL(/\/expenses\/[0-9a-f-]{36}$/);
  const heading = page.getByRole('heading', { level: 1, name: /\S/ });
  await expect(heading).not.toHaveText('Record expense');
  const no = ((await heading.textContent()) ?? '').trim();
  expect(no).not.toBe('');
  return no;
}

async function approve(page: Page, no: string) {
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('alertdialog', { name: `Approve ${no}?` }).getByRole('button', { name: 'Approve' }).click();
  await expect(headerOf(page)).toContainText('Approved');
}

test('a company-paid expense is submitted, approved with its journal posted, then voided with the posting reversed', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const reference = `E2E-EXP-${stamp}`;

  // Required details are checked before anything is sent
  await page.goto('/expenses/new');
  await settle(page);
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByText('Some details need attention. They are marked below.')).toBeVisible();
  await expect(page.getByText('Choose the bank, cash or credit card account that paid')).toBeVisible();
  await expect(page.getByText('Choose a category')).toBeVisible();
  await expect(page).toHaveURL(/\/expenses\/new$/);

  const no = await recordExpense(page, { reference, category: 'Office Supplies', description: `E2E stationery ${stamp}`, amount: '1180', paidBy: { company: 'Petty Cash' } }, 'Save and submit');
  await expect(headerOf(page)).toContainText('Submitted');
  await expect(page.getByText('Waiting for approval')).toBeVisible();
  await expect(page.getByText('Expense amount').locator('xpath=..')).toContainText('₹1,180.00');
  await expect(page.getByRole('main')).toContainText('Petty Cash');

  // Not in the ledger before approval
  await page.getByRole('tab', { name: 'Journal' }).click();
  await expect(page.getByText('Nothing posted yet')).toBeVisible();
  await page.getByRole('tab', { name: 'Overview' }).click();

  await approve(page, no);
  await page.getByRole('tab', { name: 'Journal' }).click();
  await expect(journalTables(page)).toHaveCount(1);
  const posting = journalTables(page).first();
  await expect(posting.getByRole('row').filter({ hasText: 'Office Supplies' }).getByRole('cell').nth(1)).toHaveText('₹1,180.00');
  await expect(posting.getByRole('row').filter({ hasText: 'Petty Cash' }).getByRole('cell').nth(2)).toHaveText('₹1,180.00');

  // The journal opens in Accounting and points back to the expense
  await page.getByRole('link', { name: /Open journal/ }).first().click();
  await page.waitForURL(/\/accounting\/journals\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Posted by a document')).toBeVisible();
  await expect(page.getByRole('main')).toContainText(`Expense ${no}`);
  await page.getByRole('link', { name: 'Open expense' }).click();
  await page.waitForURL(/\/expenses\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: no })).toBeVisible();

  // An approved expense cannot be edited, only voided
  await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'More expense actions' }).click();
  await page.getByRole('menuitem', { name: 'Void expense' }).click();
  const dlg = page.getByRole('alertdialog', { name: `Void ${no}?` });
  await dlg.getByRole('button', { name: 'Void expense' }).click();
  await expect(dlg.getByText('Enter a reason of at least 3 characters')).toBeVisible();
  await labelIn(dlg, 'Reason').fill('E2E: duplicate of another expense');
  await dlg.getByRole('button', { name: 'Void expense' }).click();
  await expect(headerOf(page)).toContainText('Void');
  await expect(page.getByText('Reason: E2E: duplicate of another expense.')).toBeVisible();
  await page.getByRole('tab', { name: 'Journal' }).click();
  await expect(journalTables(page)).toHaveCount(2);
  await expect(page.getByRole('tabpanel').getByText('Reversal', { exact: true })).toBeVisible();

  // The list shows it as void
  await page.goto(`/expenses?search=${reference}`);
  await expect(page.getByRole('row').filter({ hasText: no })).toContainText('Void');
  expect(errors).toEqual([]);
});

test('an employee-paid expense is approved, then reimbursed, and a receipt is attached', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const employee = `E2E Employee ${stamp}`;
  const no = await recordExpense(page, { reference: `E2E-EMP-${stamp}`, category: 'Travel Expense', description: `E2E cab fare ${stamp}`, amount: '750.50', paidBy: { employee } }, 'Save as draft');
  await expect(headerOf(page)).toContainText('Draft');
  await expect(page.getByRole('main')).toContainText(`Paid by ${employee}`);

  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(headerOf(page)).toContainText('Submitted');
  await approve(page, no);
  await expect(page.getByText(`Not yet reimbursed to ${employee}`)).toBeVisible();

  // Approval owes the employee: Dr Travel Expense / Cr Employee Reimbursements
  await page.getByRole('tab', { name: 'Journal' }).click();
  await expect(journalTables(page)).toHaveCount(1);
  await expect(journalTables(page).first().getByRole('row').filter({ hasText: 'Employee Reimbursements' }).getByRole('cell').nth(2)).toHaveText('₹750.50');
  await expect(journalTables(page).first().getByRole('row').filter({ hasText: 'Travel Expense' }).getByRole('cell').nth(1)).toHaveText('₹750.50');
  await page.getByRole('tab', { name: 'Overview' }).click();

  // Reimburse from Petty Cash
  await page.getByRole('button', { name: 'Record reimbursement' }).click();
  const dlg = page.getByRole('dialog', { name: `Record reimbursement of ${no}` });
  await expect(dlg).toContainText('₹750.50');
  await dlg.getByRole('button', { name: 'Record reimbursement' }).click();
  await expect(dlg.getByText('Choose the bank or cash account the money was paid from')).toBeVisible();
  await pickFromCombobox(page, /^Paid from/, 'Petty Cash');
  await labelIn(dlg, 'Reference').fill(`E2E-RMB-${stamp}`);
  await dlg.getByRole('button', { name: 'Record reimbursement' }).click();
  await expect(dlg).toBeHidden();
  await expect(headerOf(page)).toContainText('Reimbursed');
  await expect(page.getByText(`Ref E2E-RMB-${stamp}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record reimbursement' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Journal' }).click();
  await expect(journalTables(page)).toHaveCount(2);
  // Entries are listed in posting order: the expense, then its reimbursement.
  await expect(page.getByRole('tabpanel').getByText('Reimbursement', { exact: true })).toBeVisible();
  const reimbursement = journalTables(page).nth(1);
  await expect(reimbursement.getByRole('row').filter({ hasText: 'Employee Reimbursements' }).getByRole('cell').nth(1)).toHaveText('₹750.50');
  await expect(reimbursement.getByRole('row').filter({ hasText: 'Petty Cash' }).getByRole('cell').nth(2)).toHaveText('₹750.50');

  // Attach a receipt
  await page.getByRole('tab', { name: 'Receipts' }).click();
  await expect(page.getByText('No files attached')).toBeVisible();
  await page.getByLabel('Choose a file to attach').setInputFiles({ name: `e2e-receipt-${stamp}.png`, mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('File attached').first()).toBeVisible();
  await expect(page.getByRole('tabpanel').getByRole('listitem').filter({ hasText: `e2e-receipt-${stamp}.png` })).toContainText(' B · ');
  await expect(page.getByRole('link', { name: `Download e2e-receipt-${stamp}.png` })).toBeVisible();

  await page.goto(`/expenses?search=${encodeURIComponent(employee)}`);
  await expect(page.getByRole('row').filter({ hasText: no })).toContainText('Reimbursed');
  expect(errors).toEqual([]);
});

test('a rejected expense is corrected and submitted again', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const no = await recordExpense(page, { reference: `E2E-REJ-${stamp}`, category: 'Office Supplies', description: `E2E printer paper ${stamp}`, amount: '500', paidBy: { company: 'Petty Cash' } }, 'Save and submit');
  await expect(headerOf(page)).toContainText('Submitted');

  await page.getByRole('button', { name: 'Reject' }).click();
  const dlg = page.getByRole('alertdialog', { name: `Reject ${no}?` });
  await labelIn(dlg, 'Reason for rejecting').fill('E2E: the amount on the receipt is 550');
  await dlg.getByRole('button', { name: 'Reject' }).click();
  await expect(headerOf(page)).toContainText('Rejected');
  await expect(page.getByText('E2E: the amount on the receipt is 550')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);

  // Correct the amount: saving returns it to draft
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.waitForURL(/\/expenses\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByText('Saving your changes returns the expense to draft; submit it again for approval.')).toBeVisible();
  await expect(page.getByLabel('Line 1 amount in rupees')).toHaveValue('500.00');
  await page.getByLabel('Line 1 amount in rupees').fill('550');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForURL(/\/expenses\/[0-9a-f-]{36}$/);
  await expect(headerOf(page)).toContainText('Draft');
  await expect(page.getByText('Expense amount').locator('xpath=..')).toContainText('₹550.00');

  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(headerOf(page)).toContainText('Submitted');
  await approve(page, no);
  await page.getByRole('tab', { name: 'Journal' }).click();
  await expect(journalTables(page).first().getByRole('row').filter({ hasText: 'Office Supplies' }).getByRole('cell').nth(1)).toHaveText('₹550.00');
  // The history keeps the rejection
  await page.getByRole('tab', { name: 'History' }).click();
  await expect(page.getByRole('tabpanel')).toContainText(/Rejected/);
  expect(errors).toEqual([]);
});

test('an expense with a GST rate is refused while the organisation has no business state, and is not saved', async ({ page }) => {
  const errors = trackErrors(page);
  const stamp = newStamp();
  let created = 0;
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/expenses' && r.ok()) created++;
  });
  await page.goto('/expenses/new');
  await settle(page);
  await field(page, 'Reference').fill(`E2E-GST-${stamp}`);
  await pickFromCombobox(page, /^Paid through/, 'Petty Cash');
  await pickFromCombobox(page, /^Line 1 category/, 'Office Supplies');
  await page.getByLabel('Line 1 amount in rupees').fill('1000');
  const rates = await page.getByLabel('Line 1 GST rate').locator('option').allTextContents();
  const gst18 = rates.find((t) => t.includes('(18%)'));
  expect(gst18, `an active 18% rate among: ${rates.join(' | ')}`).toBeTruthy();
  await page.getByLabel('Line 1 GST rate').selectOption({ label: gst18 ?? '' });
  // Test organisation 9001 has no business state: the form warns before saving…
  await expect(page.getByText('Your business state is not set')).toBeVisible();
  await page.getByRole('button', { name: 'Save as draft' }).click();
  // …and the server refuses, with the reason shown on the form
  await expect(page.getByText('Not saved')).toBeVisible();
  await expect(page.getByText('Set your business state in Settings; it decides whether CGST/SGST or IGST applies.')).toBeVisible();
  await expect(page).toHaveURL(/\/expenses\/new$/);
  expect(created).toBe(0);
  // Without a rate the same expense saves
  await page.getByLabel('Line 1 GST rate').selectOption({ label: 'No GST' });
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await page.waitForURL(/\/expenses\/[0-9a-f-]{36}$/);
  await expect(headerOf(page)).toContainText('Draft');
  await expect(page.getByText('Expense amount').locator('xpath=..')).toContainText('₹1,000.00');
  // A draft can be deleted
  const no = ((await page.getByRole('heading', { level: 1 }).textContent()) ?? '').trim();
  await page.getByRole('button', { name: 'More expense actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog', { name: `Delete ${no}?` }).getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL(/\/expenses$/);
  await expect(page.getByText('Expense deleted').first()).toBeVisible();
  await page.goto(`/expenses?search=E2E-GST-${stamp}`);
  await expect(page.getByText('No expenses match')).toBeVisible();
  // The refusal (422) is the expected answer; nothing else may fail.
  expect(errors.filter((e) => !/status of 422/.test(e))).toEqual([]);
});
