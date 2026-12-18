import { expect, test, type Page } from '@playwright/test';
import { authFile, settle } from './support';

test.use({ storageState: authFile('admin', '9001') });

/** Width the sidebar's content needs beyond its own width (0 = nothing sticks out). */
const sidebarOverflow = (page: Page) =>
  page.evaluate(() => {
    const nav = document.querySelector('aside nav');
    return nav ? nav.scrollWidth - nav.clientWidth : -1;
  });

test('the sidebar never scrolls sideways, the collapsed rail is centred and spaced, and the account menu is only at the bottom', async ({ page }) => {
  await page.goto('/sales/invoices');
  await settle(page);

  // The header has no account avatar; the sidebar footer has the account menu.
  await expect(page.locator('header').getByRole('button', { name: /Account menu/ })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Sidebar' }).getByRole('button', { name: /^Account menu: Asha Admin/ })).toBeVisible();
  expect(await sidebarOverflow(page)).toBe(0);

  // Collapsed rail
  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  try {
    const rail = page.getByRole('complementary', { name: 'Sidebar' });
    // Wait for the width animation to finish.
    await expect.poll(async () => Math.round((await rail.boundingBox())?.width ?? 0)).toBe(72);
    expect(await sidebarOverflow(page)).toBe(0);
    const reports = rail.getByRole('link', { name: 'Reports' });
    const box = await reports.boundingBox();
    const railBox = await rail.boundingBox();
    expect(box && railBox).toBeTruthy();
    if (box && railBox) {
      expect(Math.round(box.width)).toBe(44);
      expect(Math.round(box.height)).toBe(44);
      // Centred in the 72 px rail (1 px border on the right): equal space on both sides, within a pixel.
      const left = box.x - railBox.x;
      const right = railBox.x + railBox.width - 1 - (box.x + box.width);
      expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
    }
    // The current module is marked, and a tooltip names the icon.
    await expect(rail.getByRole('link', { name: 'Sales' })).toHaveAttribute('aria-current', 'page');
    await reports.hover();
    await expect(page.getByRole('tooltip', { name: 'Reports' })).toBeVisible();
    // The account menu opens from the rail.
    await rail.getByRole('button', { name: 'Account menu for Asha Admin' }).click();
    await expect(page.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
    await page.keyboard.press('Escape');
  } finally {
    // Leave the test user's sidebar expanded.
    const expand = page.getByRole('button', { name: 'Expand sidebar' });
    if (await expand.count()) await expand.click();
  }
});
