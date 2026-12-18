import { expect, test, type Page } from '@playwright/test';
import { field, pickFromCombobox, settle, signIn, trackErrors } from './support';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The trial balance is balanced and the ledger check finds no unbalanced entry (both figures come from the backend). */
async function expectLedgerBalanced(page: Page) {
  await page.goto('/accounting/trial-balance');
  await settle(page);
  await expect(page.getByText('Balanced', { exact: true }).first()).toBeVisible();
  // The full-ledger check runs on request only.
  await page.getByRole('button', { name: /^(Run check|Check again)$/ }).click();
  await expect(page.getByText('Ledger balances', { exact: true })).toBeVisible();
  await expect(page.getByText(/^0$/).locator('xpath=..').filter({ hasText: 'unbalanced' })).toBeVisible();
}

test('one sale moves through contacts, sales, payments, reports and the ledger, and a void reverses it everywhere', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = trackErrors(page);
  const name = `E2E Flow ${String(Date.now() % 1_000_000)}`;

  // Contacts: a customer in test organisation 9001
  await signIn(page, '/customers/new');
  await field(page, 'Display name').fill(name);
  await field(page, 'GST treatment').selectOption('consumer');
  await field(page, 'Place of supply').selectOption('29');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  const customerUrl = page.url();

  // Sales: invoice 2 × 5,000 = 10,000, approved
  await page.goto('/sales/invoices/new');
  await settle(page);
  await pickFromCombobox(page, /^Customer/, name);
  await page.getByLabel('Line 1 description').fill('Consulting');
  await page.getByLabel('Line 1 quantity').fill('2');
  await page.getByLabel('Line 1 rate').fill('5000');
  await expect(page.getByLabel('Totals preview')).toContainText('10,000.00');
  await page.getByRole('button', { name: 'Save and approve' }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}$/);
  const invoiceUrl = page.url();
  // Wait for the saved invoice's page (its heading is the number the backend assigned).
  const heading = page.getByRole('heading', { level: 1, name: /^INV-\d+$/ });
  await expect(heading).toBeVisible();
  const invoiceNo = ((await heading.textContent()) ?? '').trim();

  // Contacts ← Sales: the customer now owes 10,000
  await page.goto(customerUrl);
  await expect(page.getByRole('main')).toContainText('10,000.00');

  // Payments: 4,000 received against the invoice
  await page.goto(invoiceUrl);
  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.waitForURL(/\/sales\/payments\/new/);
  await expect(field(page, 'Amount (₹)')).toHaveValue('10000.00');
  await field(page, 'Amount (₹)').fill('4000');
  await page.getByLabel(`Amount to apply to ${invoiceNo}`).fill('4000');
  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}$/);
  const paymentUrl = page.url();

  // Sales ← Payments: the invoice is partly paid with 6,000 due
  await page.goto(invoiceUrl);
  await expect(page.getByText('Partially paid').first()).toBeVisible();
  await expect(page.getByRole('main')).toContainText('6,000.00');

  // Contacts ← Payments: balance and statement
  await page.goto(customerUrl);
  await expect(page.getByRole('main')).toContainText('6,000.00');
  await page.getByRole('tab', { name: 'Statement' }).click();
  await expect(page.getByRole('tabpanel')).toContainText(invoiceNo);
  await expect(page.getByRole('tabpanel')).toContainText('4,000.00');

  // Reports ← all of the above
  await page.goto('/reports/customer-balances');
  await settle(page);
  await expect(page.getByRole('row', { name: new RegExp(esc(name)) })).toContainText('6,000.00');
  await page.goto('/reports/receivables-ageing');
  await settle(page);
  await expect(page.getByRole('row', { name: new RegExp(`${esc(name)}|${esc(invoiceNo)}`) }).first()).toContainText('6,000.00');

  // Accounting: every posting so far balances
  await expectLedgerBalanced(page);

  // Void the payment: the invoice, the customer and the ledger all go back
  await page.goto(paymentUrl);
  await page.getByRole('button', { name: 'Void', exact: true }).click();
  await page.getByLabel(/^Reason/).fill('E2E: payment entered against the wrong invoice');
  await page.getByRole('button', { name: 'Void payment' }).click();
  await expect(page.getByText('This payment is void')).toBeVisible();

  await page.goto(invoiceUrl);
  await expect(page.getByText('Approved').first()).toBeVisible();
  await expect(page.getByText('Partially paid')).toHaveCount(0);
  await page.goto(customerUrl);
  await expect(page.getByRole('main')).toContainText('10,000.00');
  await page.goto('/reports/customer-balances');
  await settle(page);
  await expect(page.getByRole('row', { name: new RegExp(esc(name)) })).toContainText('10,000.00');
  await expectLedgerBalanced(page);

  expect(errors).toEqual([]);
});
