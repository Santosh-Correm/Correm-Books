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
    await expect(page.getByRole('menuitem', { name: 'Log out' })).toBeVisible();
    await page.keyboard.press('Escape');
  } finally {
    // Leave the test user's sidebar expanded.
    const expand = page.getByRole('button', { name: 'Expand sidebar' });
    if (await expand.count()) await expand.click();
  }
});

test('the account menu works like Correm HRMS: Settings opens the settings sections in a popup, one click switches the theme', async ({ page }) => {
  await page.goto('/dashboard');
  await settle(page);
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' });
  // Settings is not a sidebar module any more; it lives in the account menu.
  await expect(sidebar.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0);

  const openMenu = () => sidebar.getByRole('button', { name: /^Account menu/ }).click();
  await openMenu();
  const menu = page.getByRole('menu');
  await expect(menu).toContainText('Asha Admin');
  await expect(menu).toContainText('admin@alpha.example.test');
  const items = await menu.getByRole('menuitem').allInnerTexts();
  expect(items.map((t) => t.trim())).toEqual(['Settings', 'Help & Tutorial', expect.stringMatching(/^(Light|Dark) mode$/), 'Log out']);

  // Settings: the same sections as the Settings page, in a popup; following one closes it.
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  for (const name of ['Organisation profile', 'Numbering', 'Payment terms', 'Transaction lock', 'My preferences']) {
    await expect(dialog.getByRole('link', { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await expect(dialog.getByRole('heading', { name: 'Managed elsewhere or not available yet' })).toBeVisible();
  await dialog.getByRole('link', { name: /^Numbering/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/settings\/numbering$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Numbering' })).toBeVisible();

  // One-click theme switch, and back.
  const isDark = () => page.evaluate(() => document.documentElement.classList.contains('dark'));
  const before = await isDark();
  await openMenu();
  await page.getByRole('menuitem', { name: before ? 'Light mode' : 'Dark mode' }).click();
  await expect.poll(isDark).toBe(!before);
  await openMenu();
  await page.getByRole('menuitem', { name: before ? 'Dark mode' : 'Light mode' }).click();
  await expect.poll(isDark).toBe(before);

  // Help & Tutorial starts the guided tour (its own test follows).
  await openMenu();
  await page.getByRole('menuitem', { name: 'Help & Tutorial' }).click();
  await expect(page.getByRole('dialog').filter({ hasText: 'CORREM BOOKS guide' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Help & Tutorial starts a guided tour like Correm HRMS: each step opens its page and highlights its module', async ({ page }) => {
  await page.goto('/sales/invoices');
  await settle(page);
  const sidebar = page.getByRole('complementary', { name: 'Sidebar' });
  await sidebar.getByRole('button', { name: /^Account menu/ }).click();
  await page.getByRole('menuitem', { name: 'Help & Tutorial' }).click();

  const card = page.getByRole('dialog').filter({ hasText: 'CORREM BOOKS guide' });
  await expect(card).toContainText(/Step 1 of \d+/);
  await expect(card.getByRole('heading', { name: 'Welcome to CORREM BOOKS' })).toBeVisible();
  const total = Number((/of (\d+)/.exec(await card.innerText()) ?? [])[1]);
  expect(total).toBeGreaterThan(5);
  await expect(card.getByRole('button', { name: 'Start tour' })).toBeFocused();

  // Next: the dashboard opens and its sidebar item is highlighted.
  await card.getByRole('button', { name: 'Start tour' }).click();
  await expect(card).toContainText(`Step 2 of ${String(total)}`);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(sidebar.locator('a[href="/dashboard"]')).toHaveAttribute('data-tour-target', '');

  // → and ← move between steps; Back returns.
  await page.keyboard.press('ArrowRight');
  await expect(card).toContainText(`Step 3 of ${String(total)}`);
  await expect(page).toHaveURL(/\/customers$/);
  await expect(sidebar.locator('a[href="/dashboard"]')).not.toHaveAttribute('data-tour-target', '');
  await card.getByRole('button', { name: 'Back' }).click();
  await expect(card).toContainText(`Step 2 of ${String(total)}`);

  // The last step points at the account menu; Finish closes the tour and removes the highlight.
  for (let i = 2; i < total; i++) await page.keyboard.press('ArrowRight');
  await expect(card).toContainText(`Step ${String(total)} of ${String(total)}`);
  await expect(card.getByRole('heading', { name: 'Your account menu' })).toBeVisible();
  await card.getByRole('button', { name: 'Finish' }).click();
  await expect(card).toBeHidden();
  await expect(page.locator('[data-tour-target]')).toHaveCount(0);

  // The Help page offers the same tour.
  await page.goto('/help');
  await page.getByRole('button', { name: 'Take the guided tour' }).click();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Skip' }).click();
  await expect(card).toBeHidden();
});
