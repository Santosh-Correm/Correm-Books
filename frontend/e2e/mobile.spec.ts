import { expect, test } from '@playwright/test';
import { signIn } from './support';

test('on a phone the navigation opens as a drawer and lists the modules', async ({ page }) => {
  await signIn(page, '/dashboard');
  await page.getByRole('button', { name: 'Open navigation' }).click();
  const nav = page.getByRole('navigation').filter({ hasText: 'Customers' });
  await expect(nav).toBeVisible();
  await nav.getByRole('link', { name: 'Customers' }).click();
  await expect(page).toHaveURL(/\/customers$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Customers' })).toBeVisible();
});

test('lists fit the screen without horizontal page scrolling', async ({ page }) => {
  await signIn(page, '/sales/invoices');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
