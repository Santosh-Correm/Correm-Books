import { test } from '@playwright/test';
import { expectAccessible, settle, signIn, useTheme } from './support';

const PAGES = [
  '/dashboard',
  '/customers',
  '/customers/new',
  '/vendors',
  '/sales/invoices',
  '/sales/invoices/new',
  '/sales/estimates',
  '/sales/payments/new',
  '/purchases/bills',
  '/purchases/bills/new',
  '/inventory/items',
  '/inventory/items/new',
  '/expenses',
  '/expenses/new',
  '/accounting/chart-of-accounts',
  '/accounting/journals/new',
  '/gst',
  '/banking',
  '/banking/transfers/new',
  '/reports',
  '/settings/organisation',
  '/security/audit-log',
  '/sales/orders',
  '/sales/credit-notes',
  '/sales/payments',
  '/purchases/orders',
  '/purchases/vendor-credits',
  '/purchases/payments',
  '/accounting/journals',
  '/accounting/trial-balance',
  '/gst/tax-rates',
  '/reports/profit-and-loss',
  '/reports/receivables-ageing',
  '/security',
  '/settings',
  '/settings/preferences',
  '/settings/payment-terms',
  '/settings/numbering',
  '/automation',
  '/integrations',
  // Built 2026-12-18: recurring invoices and bills, delivery challans, purchase returns, budgets, employees & payroll, projects
  '/sales/recurring-invoices',
  '/sales/recurring-invoices/new',
  '/sales/delivery-challans',
  '/sales/delivery-challans/new',
  '/purchases/recurring-bills',
  '/purchases/recurring-bills/new',
  '/purchases/returns',
  '/accounting/budgets',
  '/accounting/budgets/new',
  '/employees',
  '/employees/new',
  '/employees/payroll',
  '/employees/payroll/new',
  '/employees/payroll/settings',
  '/employees/payroll/statutory-summary',
  '/projects',
  '/projects/new',
  '/projects/timesheets',
  // GST returns and e-invoicing records (built 2026-12-19)
  '/gst/returns',
  '/gst/returns/gstr1?from=2026-11-01&to=2026-11-30',
  '/gst/returns/gstr3b?from=2026-11-01&to=2026-11-30',
  '/gst/e-invoices',
  // The remaining "Not available yet" pages
  '/inventory/stock',
];

/** Detail pages: the first record of each list (test organisation 9001 has records from the flow tests). */
const DETAIL_FROM = ['/customers', '/sales/invoices', '/sales/payments', '/purchases/bills', '/sales/delivery-challans', '/sales/recurring-invoices', '/projects'];

for (const theme of ['light', 'dark'] as const) {
  test(`automated WCAG checks pass (${theme} theme)`, async ({ page }) => {
    test.setTimeout(420_000);
    await signIn(page, '/dashboard');
    await settle(page);
    await useTheme(page, theme);
    try {
      for (const path of PAGES) {
        await page.goto(path);
        await settle(page);
        await expectAccessible(page, `${path} (${theme})`);
      }
      for (const list of DETAIL_FROM) {
        await page.goto(list);
        await settle(page);
        await page.getByRole('table').getByRole('link').first().click();
        await page.waitForURL(/\/[0-9a-f-]{36}$/);
        await settle(page);
        await expectAccessible(page, `first record of ${list} (${theme})`);
      }
    } finally {
      // Leave the test user on the light theme.
      if (theme === 'dark') await useTheme(page, 'light');
    }
  });
}

/** Pages seen without a session: the sign-in hand-over and the suite status pages. */
test.describe('signed-out pages', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  for (const theme of ['light', 'dark'] as const) {
    test(`pass automated WCAG checks (${theme} theme)`, async ({ page }) => {
      // With nothing stored the app is dark (checklist 2.4); store the theme under test before the first paint.
      await page.addInitScript((t) => { localStorage.setItem('cb-theme', t); }, theme);
      await page.emulateMedia({ colorScheme: theme });
      for (const path of ['/dev/sign-in', '/no-access', '/auth/error', '/organisation-deleted']) {
        await page.goto(path);
        await settle(page);
        await expectAccessible(page, `${path} (${theme}, signed out)`);
      }
    });
  }
});
