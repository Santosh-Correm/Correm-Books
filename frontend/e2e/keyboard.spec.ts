import { expect, test } from '@playwright/test';
import { settle, signIn } from './support';

test('after navigation focus is on the page heading, and the skip link reaches the main content', async ({ page }) => {
  await signIn(page, '/dashboard');
  await settle(page);
  await page.getByRole('link', { name: 'Customers' }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Customers' })).toBeFocused();
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await skip.focus();
  await expect(skip).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
});

test('the command palette opens with Ctrl+K and navigates', async ({ page }) => {
  await signIn(page, '/dashboard');
  await settle(page);
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.keyboard.type('Invoices');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/sales\/invoices/);
});

test('leaving a changed form asks first', async ({ page }) => {
  await signIn(page, '/customers/new');
  await page.getByLabel(/^\s*Display name/).fill('Unsaved draft');
  await page.getByRole('link', { name: 'Dashboard' }).first().click();
  await expect(page.getByRole('alertdialog', { name: 'Leave without saving?' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/\/customers\/new$/);
});
