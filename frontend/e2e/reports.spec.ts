import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { authFile, field, settle, trackErrors } from './support';

/** The report centre and every backend report, test organisation 9001. */
test.use({ storageState: authFile('admin', '9001') });

const uid = () => String(Date.now() % 1_000_000);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "d MMM yyyy", as the app formats dates. */
const fmt = (d: Date) => `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()] ?? ''} ${String(d.getFullYear())}`;
const iso = (d: Date) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The 12 reports of src/modules/reports/catalog.ts. */
const REPORTS = [
  { slug: 'profit-and-loss', title: 'Profit and loss', kind: 'period' },
  { slug: 'balance-sheet', title: 'Balance sheet', kind: 'asOf' },
  { slug: 'cash-flow', title: 'Cash flow statement', kind: 'period' },
  { slug: 'trial-balance', title: 'Trial balance', kind: 'asOf' },
  { slug: 'general-ledger', title: 'General ledger', kind: 'ledger' },
  { slug: 'receivables-ageing', title: 'Receivables ageing', kind: 'ageing' },
  { slug: 'customer-balances', title: 'Customer balances', kind: 'asOf' },
  { slug: 'sales-by-customer', title: 'Sales by customer', kind: 'period' },
  { slug: 'payables-ageing', title: 'Payables ageing', kind: 'ageing' },
  { slug: 'vendor-balances', title: 'Vendor balances', kind: 'asOf' },
  { slug: 'purchases-by-vendor', title: 'Purchases by vendor', kind: 'period' },
  { slug: 'gst-summary', title: 'GST summary', kind: 'period' },
] as const;

/** The report body (the card after the filter form). */
const reportCard = (page: Page) => page.getByRole('main').locator('form + section');
const noReportError = async (page: Page) => {
  await expect(page.getByText('Could not run this report')).toHaveCount(0);
  await expect(page.getByText('The report could not be refreshed')).toHaveCount(0);
  await expect(page.getByText('This report cannot run with these filters')).toHaveCount(0);
};

async function download(page: Page) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download CSV' }).click()]);
  return { name: file.suggestedFilename(), lines: readFileSync(await file.path(), 'utf8').split(/\r?\n/).filter(Boolean) };
}

test('the report centre lists all 12 reports and each one runs without an error', async ({ page }) => {
  test.setTimeout(150_000);
  const errors = trackErrors(page);
  await page.goto('/reports');
  await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
  await expect(page.getByText('12 reports')).toBeVisible();
  for (const r of REPORTS) await expect(page.getByRole('link', { name: new RegExp(`^${r.title}`) })).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search reports' }).fill('ageing');
  await expect(page.getByText('2 reports')).toBeVisible();
  await page.getByRole('searchbox', { name: 'Search reports' }).fill('');

  const today = new Date();
  for (const r of REPORTS) {
    await page.goto('/reports');
    await page.getByRole('link', { name: new RegExp(`^${r.title}`) }).click();
    await page.waitForURL(new RegExp(`/reports/${r.slug}`));
    await expect(page.getByRole('heading', { level: 1, name: r.title })).toBeVisible();
    await expect(page.getByRole('form', { name: `${r.title} filters` })).toBeVisible();
    await settle(page);
    if (r.kind === 'ledger') {
      // The ledger needs an account first
      await expect(page.getByText('Choose an account', { exact: true })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Download CSV' })).toHaveCount(0);
      continue;
    }
    const card = reportCard(page);
    await expect(card.getByText('Alpha Traders (test organisation)')).toBeVisible();
    await expect(card.getByText(r.title, { exact: true })).toBeVisible();
    const subtitle = r.kind === 'period' ? /^From \d{1,2} \w{3} \d{4} to \d{1,2} \w{3} \d{4}$/ : new RegExp(`^As of ${fmt(today)}$`);
    await expect(card.getByText(subtitle).first()).toBeVisible();
    await expect(card.getByRole('table').first()).toBeVisible();
    await expect(card.getByRole('table').first().getByRole('row').nth(1)).toBeVisible();
    await expect(card.getByText('₹', { exact: false }).first()).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download CSV' })).toBeVisible();
    await noReportError(page);
  }
  expect(errors).toEqual([]);
});

test('changing the period re-runs a report: presets and custom dates, period and as-of', async ({ page }) => {
  const errors = trackErrors(page);
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth();
  const lastMonth = { from: new Date(y, m - 1, 1), to: new Date(y, m, 0) };
  const thisMonth = { from: new Date(y, m, 1), to: new Date(y, m + 1, 0) };

  await page.goto('/reports/profit-and-loss');
  const card = reportCard(page);
  await expect(card.getByText(/^From .* to /)).toBeVisible();

  const plRequest = (from: Date, to: Date) =>
    page.waitForResponse((res) => res.url().includes(`/api/v1/reports/profit-and-loss?from=${iso(from)}&to=${iso(to)}`) && res.status() === 200);

  // Last month
  await field(page, 'Period').selectOption('last_month');
  await expect(field(page, 'From')).toHaveValue(iso(lastMonth.from));
  await expect(field(page, 'To')).toHaveValue(iso(lastMonth.to));
  let ran = plRequest(lastMonth.from, lastMonth.to);
  await page.getByRole('button', { name: 'Run report' }).click();
  await ran;
  await expect(page).toHaveURL(/period=last_month/);
  await expect(card.getByText(`From ${fmt(lastMonth.from)} to ${fmt(lastMonth.to)}`, { exact: true })).toBeVisible();
  await expect(card.getByRole('row', { name: /Net profit/ })).toBeVisible();

  // This month
  await field(page, 'Period').selectOption('this_month');
  ran = plRequest(thisMonth.from, thisMonth.to);
  await page.getByRole('button', { name: 'Run report' }).click();
  await ran;
  await expect(page).toHaveURL(/period=this_month/);
  await expect(card.getByText(`From ${fmt(thisMonth.from)} to ${fmt(thisMonth.to)}`, { exact: true })).toBeVisible();

  // Custom dates; an inverted range is refused
  await field(page, 'From').fill('2026-05-10');
  await field(page, 'To').fill('2026-05-01');
  await page.getByRole('button', { name: 'Run report' }).click();
  await expect(page.getByText('The start date must be on or before the end date.')).toBeVisible();
  await field(page, 'To').fill('2026-06-20');
  await expect(field(page, 'Period')).toHaveValue('custom');
  ran = plRequest(new Date(2026, 4, 10), new Date(2026, 5, 20));
  await page.getByRole('button', { name: 'Run report' }).click();
  await ran;
  await expect(page).toHaveURL(/from=2026-05-10&to=2026-06-20/);
  await expect(card.getByText('From 10 May 2026 to 20 Jun 2026', { exact: true })).toBeVisible();
  // The bookmarked URL opens the same report
  await page.reload();
  await expect(card.getByText('From 10 May 2026 to 20 Jun 2026', { exact: true })).toBeVisible();

  // An as-of report: end of last month
  await page.goto('/reports/balance-sheet');
  await expect(reportCard(page).getByText(`As of ${fmt(today)}`, { exact: true })).toBeVisible();
  await field(page, 'As of').selectOption('end_last_month');
  await expect(field(page, 'Date')).toHaveValue(iso(lastMonth.to));
  const bs = page.waitForResponse((res) => res.url().includes(`/api/v1/reports/balance-sheet?asOf=${iso(lastMonth.to)}`) && res.status() === 200);
  await page.getByRole('button', { name: 'Run report' }).click();
  await bs;
  await expect(reportCard(page).getByText(`As of ${fmt(lastMonth.to)}`, { exact: true })).toBeVisible();
  await expect(reportCard(page).getByRole('row', { name: /Total assets/ })).toBeVisible();

  // An ageing report: interval options
  await page.goto('/reports/receivables-ageing');
  await field(page, 'Interval (days)').fill('30');
  await field(page, 'Number of intervals').fill('3');
  const ageing = page.waitForResponse((res) => res.url().includes('/api/v1/reports/receivables-ageing') && res.url().includes('intervalDays=30') && res.url().includes('intervals=3') && res.status() === 200);
  await page.getByRole('button', { name: 'Run report' }).click();
  await ageing;
  await expect(page).toHaveURL(/intervalDays=30&intervals=3/);
  await expect(reportCard(page).getByRole('columnheader', { name: /61\D+90/ })).toBeVisible();
  await field(page, 'Number of intervals').fill('13');
  await page.getByRole('button', { name: 'Run report' }).click();
  await expect(page.getByText('The number of intervals must be between 1 and 12.')).toBeVisible();
  await noReportError(page);
  expect(errors).toEqual([]);
});

test('CSV downloads: profit and loss, trial balance, customer balances and the general ledger', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const n = uid();
  // A customer with an opening balance today guarantees a customer balance row and a receivables posting.
  const name = `E2E Report Customer ${n}`;
  const today = iso(new Date());
  await page.goto('/customers/new');
  await field(page, 'Display name').fill(name);
  await field(page, 'GST treatment').selectOption('consumer');
  await field(page, 'Place of supply').selectOption('29');
  await page.getByRole('tab', { name: 'GST and terms' }).click();
  await field(page, 'Opening balance (₹)').fill('1234.56');
  await field(page, 'Opening balance date').fill(today);
  await page.getByRole('button', { name: 'Save customer' }).click();
  await page.waitForURL(/\/customers\/[0-9a-f-]{36}$/);

  await page.goto('/reports/profit-and-loss?period=this_month');
  await expect(reportCard(page).getByRole('row', { name: /Net profit/ })).toBeVisible();
  const pl = await download(page);
  expect(pl.name).toMatch(/^profit-and-loss_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
  expect(pl.lines[0]).toBe('group,section,code,account,amount');
  expect(pl.lines.some((l) => l.startsWith('Profit and Loss,Summary,,Net Profit,'))).toBe(true);

  await page.goto('/reports/trial-balance');
  await expect(page.getByText('Balanced', { exact: true }).or(page.getByText('Does not balance', { exact: true }))).toBeVisible();
  const tb = await download(page);
  expect(tb.name).toBe(`trial-balance_${today}.csv`);
  expect(tb.lines[0]).toBe('code,account,type,debit,credit');
  expect(tb.lines.some((l) => l.startsWith('1100,Accounts Receivable,asset,'))).toBe(true);
  expect(tb.lines.at(-1)).toMatch(/^,Total,,[\d.]+,[\d.]+$/);

  await page.goto('/reports/customer-balances');
  await expect(reportCard(page).getByRole('row', { name: new RegExp(name) })).toContainText('1,234.56');
  const cb = await download(page);
  expect(cb.name).toBe(`customer-balances_${today}.csv`);
  expect(cb.lines[0]).toBe('customer,balance');
  expect(cb.lines).toContain(`${name},1234.56`);

  // The general ledger asks for an account first, then shows its postings, and downloads them
  await page.goto('/reports/general-ledger');
  await expect(page.getByText('Choose an account', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Run report' }).click();
  await expect(page.getByText('Choose the account whose ledger you want to see.')).toBeVisible();
  await page.getByRole('combobox', { name: 'Account', exact: true }).click();
  await page.getByPlaceholder('Type to search…').fill('Accounts Receivable');
  await page.getByRole('listbox').getByRole('option', { name: /1100 · Accounts Receivable/ }).click();
  await field(page, 'Period').selectOption('this_month');
  await page.getByRole('button', { name: 'Run report' }).click();
  await expect(page).toHaveURL(/period=this_month&accountId=[0-9a-f-]{36}/);
  const ledger = reportCard(page).getByRole('table');
  await expect(ledger.getByRole('row', { name: /Opening balance/ })).toBeVisible();
  await expect(ledger.getByRole('row', { name: /Closing balance/ })).toBeVisible();
  await expect(reportCard(page).getByText(/^(1100 · )?Accounts Receivable · From \d/)).toBeVisible();
  // At least our own opening-balance posting is in this month (header, opening, postings…, closing in the footer)
  expect(await ledger.locator('tbody tr').count()).toBeGreaterThanOrEqual(2);
  await expect(ledger.locator('tbody tr').nth(1).getByRole('cell').first()).toHaveText(/\d{1,2} \w{3} \d{4}/);
  const gl = await download(page);
  expect(gl.name).toMatch(/^general-ledger_1100_\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/);
  expect(gl.lines[0]).toBe('date,entry,source,number,description,debit,credit,balance');
  expect(gl.lines.some((l) => l.includes('Opening balance'))).toBe(true);
  expect(gl.lines.some((l) => l.includes('1234.56'))).toBe(true);
  expect(errors).toEqual([]);
});

test('the trial balance links each account to its general ledger', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/reports/trial-balance');
  const card = reportCard(page);
  const link = card.getByRole('link', { name: 'Accounts Receivable' });
  await expect(link).toBeVisible();
  await link.click();
  await page.waitForURL(/\/reports\/general-ledger\?accountId=[0-9a-f-]{36}&to=\d{4}-\d{2}-\d{2}$/);
  await expect(page.getByRole('heading', { level: 1, name: 'General ledger' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Account', exact: true })).toContainText('Accounts Receivable');
  await expect(reportCard(page).getByText(/^(1100 · )?Accounts Receivable · From .* to /)).toBeVisible();
  await expect(reportCard(page).getByRole('row', { name: /Closing balance/ })).toBeVisible();
  // A posting links back to its source document or party
  await expect(reportCard(page).getByRole('link').first()).toBeVisible();
  await noReportError(page);
  expect(errors).toEqual([]);
});

test('the GST summary report loads with every component and says it is not a GST return', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/reports/gst-summary');
  await expect(page.getByRole('heading', { level: 1, name: 'GST summary' })).toBeVisible();
  const card = reportCard(page);
  await expect(card.getByText('Not a GST return')).toBeVisible();
  const table = card.getByRole('table', { name: /GST summary by tax component/ });
  for (const c of ['CGST', 'SGST / UTGST', 'IGST', 'Cess']) await expect(table.getByRole('rowheader', { name: c, exact: true })).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Net payable' })).toBeVisible();
  await field(page, 'Period').selectOption('last_fy');
  await page.getByRole('button', { name: 'Run report' }).click();
  await expect(page).toHaveURL(/period=last_fy/);
  await expect(card.getByText('From 01 Apr 2025 to 31 Mar 2026', { exact: true })).toBeVisible();
  const gst = await download(page);
  expect(gst.name).toBe('gst-summary_2025-04-01_2026-03-31.csv');
  expect(gst.lines[0]).toMatch(/^component,/);
  await noReportError(page);
  expect(errors).toEqual([]);
});
