import { expect, test } from '@playwright/test';
import { authFile, expectAccessible } from './support';

/**
 * A page whose code cannot be loaded (a new version was deployed while the tab
 * was open, a file was renamed, or the connection dropped) never shows the
 * router's developer screen: it reloads itself once to fetch the current
 * version, and if that does not help it explains what happened, offers Reload,
 * and keeps the header and sidebar working. Read-only, organisation 9001.
 */
test.use({ storageState: authFile('admin', '9001') });

/** The Items page's code: /src/…/ItemListPage.tsx in development, /assets/ItemListPage-<hash>.js in a build. */
const ITEMS_PAGE_CODE = '**/ItemListPage*';

test('a page whose code fails to load reloads once, then explains and offers Reload, with the shell still working', async ({ page }) => {
  let attempts = 0;
  let documentLoads = 0;
  page.on('request', (r) => { if (r.resourceType() === 'document' && r.frame() === page.mainFrame()) documentLoads += 1; });
  await page.route(ITEMS_PAGE_CODE, (route) => {
    attempts += 1;
    return route.abort('failed');
  });

  await page.goto('/inventory/items');
  const heading = page.getByRole('heading', { name: 'This page could not be opened' });
  await expect(heading).toBeVisible({ timeout: 20_000 });
  // One automatic reload (two attempts in two document loads), then it stopped instead of looping.
  expect(attempts).toBe(2);
  expect(documentLoads).toBe(2);
  await page.waitForTimeout(1_500);
  expect(attempts).toBe(2);

  // Plain words only: no developer screen, no file paths.
  await expect(page.getByText('Unexpected Application Error')).toHaveCount(0);
  await expect(page.getByText(/ItemListPage|dynamically imported/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Reload page' })).toBeVisible();
  await expectAccessible(page, 'route error page');

  // The header and sidebar still work: go somewhere else and come back.
  const nav = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('navigation', { name: 'Main' });
  await nav.getByRole('link', { name: 'Dashboard', exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(heading).toHaveCount(0);
  await page.goBack();
  await expect(heading).toBeVisible();

  // Once the code is reachable again, "Reload page" opens the page normally.
  await page.unroute(ITEMS_PAGE_CODE);
  await page.getByRole('button', { name: 'Reload page' }).click();
  await expect(page.getByRole('heading', { name: 'Items', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(heading).toHaveCount(0);
});

test('a dropped connection while opening a page recovers on its own with one automatic reload', async ({ page }) => {
  let attempts = 0;
  await page.goto('/dashboard');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  // Only the first attempt fails, as when the connection drops for a moment.
  await page.route(ITEMS_PAGE_CODE, (route) => {
    attempts += 1;
    return attempts === 1 ? route.abort('failed') : route.continue();
  });

  const nav = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('navigation', { name: 'Main' });
  const items = nav.getByRole('link', { name: 'Items', exact: true });
  if (!(await items.isVisible())) await nav.getByRole('button', { name: /Show Inventory pages/ }).click();
  await items.click();

  await expect(page.getByRole('heading', { name: 'Items', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'This page could not be opened' })).toHaveCount(0);
  expect(attempts).toBe(2);
});
