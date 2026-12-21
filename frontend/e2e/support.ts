import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/** Only the dedicated test organisations; company organisations are never used for tests. */
const TEST_ORGS = new Set(['9001', '9002']);
export type TestUser = 'admin' | 'accountant' | 'staff' | 'viewer' | 'noseat' | 'beta-admin';

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A form control by its visible label (the label may carry a visual "*"). */
export const field = (page: Page, name: string) => page.getByLabel(new RegExp(`^\\s*${esc(name)}\\s*\\*?\\s*$`));

/**
 * The backend allows RATE_LIMIT_AUTH_PER_MINUTE sign-in requests per address per minute (default 30) and
 * each sign-in uses about three. When it says to wait, the helper waits for the window to pass.
 */
const RATE_LIMIT_WAIT_MS = 61_000;
const rateLimitMessage = (page: Page) => page.getByText(/too many (requests|sign-in attempts)/i).first();

/** Signs in through the development sign-in page and lands on `path`. */
export async function signIn(page: Page, path = '/dashboard', user: TestUser = 'admin', org = '9001') {
  if (!TEST_ORGS.has(org)) throw new Error(`Refusing to test against organisation ${org}: use 9001 or 9002.`);
  for (let attempt = 1; ; attempt++) {
    await page.goto(path);
    await page.waitForURL((u) => u.pathname.startsWith('/dev/sign-in') || u.pathname === '/auth/error');
    // Either the sign-in form (fixtures loaded) or the rate-limit message appears.
    await expect(field(page, 'Test user').or(rateLimitMessage(page))).toBeVisible();
    if (!(await rateLimitMessage(page).isVisible())) {
      await field(page, 'Test user').selectOption(user);
      if (await field(page, 'Test organisation').isEnabled()) await field(page, 'Test organisation').selectOption(org);
      await page.getByRole('button', { name: /sign in/i }).click();
      const outcome = await Promise.race([
        page.waitForURL((u) => !u.pathname.startsWith('/dev/')).then(() => 'signed-in' as const, () => 'none' as const),
        rateLimitMessage(page).waitFor().then(() => 'limited' as const, () => 'none' as const),
      ]);
      if (outcome === 'signed-in') return;
      if (outcome === 'none') throw new Error('Sign-in neither completed nor reported a rate limit.');
    }
    if (attempt === 3) throw new Error('Sign-in was still rate-limited after waiting twice.');
    test.info().setTimeout(test.info().timeout + RATE_LIMIT_WAIT_MS);
    await page.waitForTimeout(RATE_LIMIT_WAIT_MS);
  }
}

/** Sets the theme with the one-click switch in the account menu at the bottom of the sidebar (also saved as the user's preference). */
export async function useTheme(page: Page, theme: 'light' | 'dark') {
  const isDark = () => page.evaluate(() => document.documentElement.classList.contains('dark'));
  if ((await isDark()) === (theme === 'dark')) return;
  await page.getByRole('complementary', { name: 'Sidebar' }).getByRole('button', { name: /^Account menu/ }).click();
  await page.getByRole('menuitem', { name: theme === 'dark' ? 'Dark mode' : 'Light mode' }).click();
  await expect.poll(isDark).toBe(theme === 'dark');
}

/**
 * Signed-in browser states made once per run by `auth.setup.ts` and reused while still valid, so tests do
 * not each spend sign-in requests. Use in a spec with `test.use({ storageState: authFile('admin') })`.
 */
export const AUTH_STATES = [
  ['admin', '9001'],
  ['accountant', '9001'],
  ['staff', '9001'],
  ['viewer', '9001'],
  ['admin', '9002'],
] as const satisfies readonly (readonly [TestUser, string])[];
export const authFile = (user: TestUser = 'admin', org = '9001') => {
  if (!TEST_ORGS.has(org)) throw new Error(`Refusing to test against organisation ${org}: use 9001 or 9002.`);
  return `e2e/.auth/${user}-${org}.json`;
};

/** Waits until queries have settled. */
export async function settle(page: Page) {
  await page.waitForLoadState('networkidle');
}

/** Picks the first option matching `search` in a server-searched combobox. */
export async function pickFromCombobox(page: Page, name: RegExp, search: string) {
  await page.getByRole('combobox', { name }).click();
  await page.getByPlaceholder('Type to search…').fill(search);
  // Wait for the server-searched result, not the options shown before the search ran.
  await page.getByRole('listbox').getByRole('option').filter({ hasText: search }).first().click();
}

/** WCAG 2.2 A/AA automated checks (axe finds a subset of issues; manual checks are in the accessibility report). */
export async function expectAccessible(page: Page, label: string) {
  // Check what the user sees at rest: let finite animations and transitions (a notification fading in
  // or out, a dialog opening) finish first, or axe measures text while it is half transparent.
  // Endless ones (loading spinners) are ignored.
  await page
    .waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getComputedTiming().endTime === Infinity), undefined, { timeout: 5_000 })
    .catch(() => undefined);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.impact ?? 'n/a'}): ${v.nodes.length} × ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(summary, `axe violations on ${label}`).toEqual([]);
}

/** Collects page errors and console errors (expected 401 probes excluded). */
export function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/status of 40[134]/.test(m.text())) errors.push(m.text());
  });
  return errors;
}
