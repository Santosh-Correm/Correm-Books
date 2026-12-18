import { expect, test } from '@playwright/test';
import { field, pickFromCombobox, settle, signIn, trackErrors } from './support';

test('customer → invoice → approve → payment → paid, with the journal posted', async ({ page }) => {
  const errors = trackErrors(page);
  // A fresh customer in test organisation 9001
  await signIn(page, '/customers/new');
  const name = `E2E Customer ${String(Date.now() % 1_000_000)}`;
  await field(page, 'Display name').fill(name);
  await field(page, 'GST treatment').selectOption('consumer');
  await field(page, 'Place of supply').selectOption('29');
  await expect(field(page, 'Place of supply')).toHaveValue('29');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  await expect(page.getByText('29 · Karnataka').first()).toBeVisible();

  // Invoice for that customer
  await page.goto('/sales/invoices/new');
  await settle(page);
  await pickFromCombobox(page, /^Customer/, name);
  await page.getByLabel('Line 1 description').fill('Implementation services');
  await page.getByLabel('Line 1 quantity').fill('3');
  await page.getByLabel('Line 1 rate').fill('1250.50');
  await expect(page.getByLabel('Totals preview')).toContainText('3,751.50');
  await page.getByRole('button', { name: 'Save and approve' }).click();
  await page.waitForURL(/\/sales\/invoices\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Approved').first()).toBeVisible();
  const invoiceUrl = page.url();

  // Payment for the full balance
  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.waitForURL(/\/sales\/payments\/new/);
  await expect(field(page, 'Amount (₹)')).toHaveValue('3751.50');
  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.waitForURL(/\/sales\/payments\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Recorded').first()).toBeVisible();

  // The invoice is paid and its journal balances
  await page.goto(invoiceUrl);
  await expect(page.getByText('Paid').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Journal' }).click();
  await expect(page.getByRole('cell', { name: /Accounts Receivable/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Total/ })).toContainText('3,751.50');
  expect(errors).toEqual([]);
});

test('the form names the place of supply when neither the customer nor the business has a state', async ({ page }) => {
  await signIn(page, '/customers/new');
  const name = `E2E No State ${String(Date.now() % 1_000_000)}`;
  await field(page, 'Display name').fill(name);
  await field(page, 'GST treatment').selectOption('consumer');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);
  await page.goto('/sales/invoices/new');
  await settle(page);
  await pickFromCombobox(page, /^Customer/, name);
  await page.getByLabel('Line 1 description').fill('Service');
  await page.getByLabel('Line 1 rate').fill('100');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByText(/Choose the place of supply/)).toBeVisible();
  await expect(page).toHaveURL(/\/sales\/invoices\/new$/);
});

test('the form refuses an invoice without a customer or lines', async ({ page }) => {
  await signIn(page, '/sales/invoices/new');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByText('Some details need attention. They are marked below.')).toBeVisible();
  await expect(page).toHaveURL(/\/sales\/invoices\/new$/);
});
