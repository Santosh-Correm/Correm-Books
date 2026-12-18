import { expect, test } from '@playwright/test';
import { field, pickFromCombobox, settle, signIn, trackErrors } from './support';

test('vendor → bill → approve → payment made → paid, with the journal posted', async ({ page }) => {
  const errors = trackErrors(page);
  const stamp = String(Date.now() % 1_000_000);

  // A fresh unregistered vendor in test organisation 9001 (no GST can be charged on its bills)
  await signIn(page, '/vendors/new');
  const name = `E2E Vendor ${stamp}`;
  await field(page, 'Display name').fill(name);
  await field(page, 'GST treatment').selectOption('unregistered_business');
  await field(page, 'Source of supply').selectOption('29');
  await page.getByRole('button', { name: 'Save vendor' }).click();
  await page.waitForURL(/\/vendors\/[0-9a-f-]{36}$/);
  await expect(page.getByText('29 · Karnataka').first()).toBeVisible();

  // Bill from that vendor
  await page.goto('/purchases/bills/new');
  await settle(page);
  await pickFromCombobox(page, /^Vendor/, name);
  await field(page, 'Bill number').fill(`E2E-B-${stamp}`);
  await page.getByLabel('Line 1 description').fill('Office chairs');
  await page.getByLabel('Line 1 quantity').fill('4');
  await page.getByLabel('Line 1 rate').fill('2499.75');
  await expect(page.getByLabel('Totals preview')).toContainText('9,999.00');
  await page.getByRole('button', { name: 'Save and approve' }).click();
  await page.waitForURL(/\/purchases\/bills\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Open').first()).toBeVisible();
  const billUrl = page.url();

  // Pay the full balance from a cash or bank account
  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.waitForURL(/\/purchases\/payments\/new/);
  await expect(field(page, 'Amount (₹)')).toHaveValue('9999.00');
  await page.getByRole('combobox', { name: /^Paid through/ }).click();
  await page.getByRole('listbox').getByRole('option').first().click();
  await page.getByRole('button', { name: 'Record payment' }).click();
  await page.waitForURL(/\/purchases\/payments\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Recorded').first()).toBeVisible();

  // The bill is paid and its journal balances
  await page.goto(billUrl);
  await expect(page.getByText('Paid').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Journal' }).click();
  await expect(page.getByRole('cell', { name: /Accounts Payable/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Total/ })).toContainText('9,999.00');
  expect(errors).toEqual([]);
});

test('a bill needs a bill number before it is sent to the backend', async ({ page }) => {
  await signIn(page, '/purchases/bills/new');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByText('Some details need attention. They are marked below.')).toBeVisible();
  await expect(page).toHaveURL(/\/purchases\/bills\/new$/);
});
