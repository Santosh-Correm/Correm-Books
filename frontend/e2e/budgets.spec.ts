import { expect, test, type APIRequestContext, type Locator } from '@playwright/test';
import { authFile, expectAccessible, field, pickFromCombobox, settle, trackErrors } from './support';

/**
 * Accounting → Budgets (test organisation 9001). Accounts, the previous and current year's ledger
 * entries and one blocking budget are made through the API with unique names; the budget itself is
 * made, changed and deleted through the screens. Every actual figure checked comes from the ledger
 * entries made here (the accounts are new, so nothing else posts to them).
 */

const WRITE = { 'X-App-Request': '1' };
const UUID = '[0-9a-f-]{36}';
const ACCESS_DENIED = 'You do not have access to this';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newStamp = () => String(Date.now() % 1_000_000).padStart(6, '0');

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

interface FiscalYear { startYear: number; label: string; start: string; end: string }

async function apiGet<T>(req: APIRequestContext, path: string): Promise<T> {
  const res = await req.get(`/api/v1${path}`);
  expect(res.status(), `GET ${path}: ${await res.text()}`).toBe(200);
  return ((await res.json()) as { data: T }).data;
}
async function apiPost<T>(req: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await req.post(`/api/v1${path}`, { data, headers: WRITE });
  expect(res.ok(), `POST ${path} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}
async function apiDelete(req: APIRequestContext, path: string) {
  const res = await req.delete(`/api/v1${path}`, { headers: WRITE });
  expect([200, 204], `DELETE ${path} → ${String(res.status())}`).toContain(res.status());
}

/** Period wording of a financial year starting on `start` (YYYY-MM-01), as the app writes it. */
function periodsOf(start: string) {
  const [y = 0, m = 1] = start.split('-').map(Number);
  const at = (i: number) => ({ year: y + Math.floor((m - 1 + i) / 12), month: (m - 1 + i) % 12 });
  const s = (i: number) => `${SHORT[at(i).month] ?? ''} ${String(at(i).year)}`;
  const l = (i: number) => `${LONG[at(i).month] ?? ''} ${String(at(i).year)}`;
  const half = (from: number, to: number, which: string) => ({
    label: `${s(from)} – ${s(to)}`,
    title: `${which} half, ${LONG[at(from).month] ?? ''}${at(from).year === at(to).year ? '' : ` ${String(at(from).year)}`} to ${l(to)}`,
  });
  return { month: (i: number) => ({ label: s(i), title: l(i) }), h1: half(0, 5, 'First'), h2: half(6, 11, 'Second') };
}

/** A row of a table whose row header starts with `name`. */
const rowOf = (table: Locator, name: string) => table.getByRole('row').filter({ has: table.page().getByRole('rowheader', { name: new RegExp(`^${esc(name)}`) }) });
/** The row headers of a table, reduced to the labels given (in the order they appear). */
async function rowOrder(table: Locator, labels: string[]): Promise<string[]> {
  // The table renders after the report arrives; read it only once its rows are there.
  await expect(table.getByRole('rowheader').first()).toBeVisible();
  const texts = await table.getByRole('rowheader').allTextContents();
  return texts.map((t) => labels.find((l) => t.trim() === l || t.trim().startsWith(l)) ?? '').filter((t) => t !== '');
}

test.describe('budgets as an administrator', () => {
  test.use({ storageState: authFile('admin', '9001') });
  /** Budgets made by the test, removed afterwards even when it fails part-way (one already deleted answers 404). */
  const made: string[] = [];
  test.afterEach(async ({ page }) => {
    for (const id of made.splice(0)) {
      const res = await page.request.delete(`/api/v1/budgets/${id}`, { headers: WRITE });
      expect([200, 204, 404], `clean-up of budget ${id}`).toContain(res.status());
    }
  });

  test('a budget is planned (Zoho order, fill, prefill +%, half-yearly), compared with the ledger, filtered, edited and deleted', async ({ page }) => {
    test.setTimeout(300_000);
    const errors = trackErrors(page);
    const stamp = newStamp();
    const req = page.request;

    // ---- data: four new accounts (codes fix the order), last year's and this year's ledger entries
    const fy = await apiGet<{ current: FiscalYear }>(req, '/budgets/fiscal-years');
    const year = fy.current;
    const p = periodsOf(year.start);
    const prevStart = `${String(year.startYear - 1)}${year.start.slice(4)}`;
    const acct = async (name: string, code: string, subtype: string) => (await apiPost<{ id: string }>(req, '/accounts', { name, code, subtype, description: 'Made by the budgets end-to-end test' })).id;
    const sales = `E2E Bgt Sales ${stamp}`;
    const interest = `E2E Bgt Interest ${stamp}`;
    const materials = `E2E Bgt Materials ${stamp}`;
    const rent = `E2E Bgt Rent ${stamp}`;
    const salesId = await acct(sales, `B${stamp}2`, 'income');
    await acct(interest, `B${stamp}1`, 'other_income');
    await acct(materials, `B${stamp}3`, 'cost_of_goods_sold');
    const rentId = await acct(rent, `B${stamp}4`, 'expense');
    const clearing = await acct(`E2E Bgt Clearing ${stamp}`, `B${stamp}9`, 'other_current_asset');
    const journal = (date: string, debit: string, credit: string, amount: string) =>
      apiPost(req, '/journals', { date, notes: 'Budgets end-to-end test', lines: [{ accountId: debit, debit: amount }, { accountId: credit, credit: amount }] });
    // Last year (the prefill source): sales 2,000 and rent 1,000 in the first month.
    await journal(prevStart, clearing, salesId, '2000');
    await journal(prevStart, rentId, clearing, '1000');
    // This year (the actuals): sales 2,500 and rent 1,500 in the first month.
    await journal(year.start, clearing, salesId, '2500');
    await journal(year.start, rentId, clearing, '1500');

    // A budget whose name the new one first collides with (case and spaces differ).
    const taken = `E2E Budget ${stamp} taken`;
    const blocker = await apiPost<{ id: string }>(req, '/budgets', { name: taken, fiscalYear: year.startYear, period: 'yearly', lines: [{ accountId: rentId, amounts: ['1'] }] });
    made.push(blocker.id);

    // ---- list → new
    await page.goto('/accounting/budgets');
    await expect(page.getByRole('heading', { level: 1, name: 'Budgets' })).toBeVisible();
    await page.getByRole('link', { name: 'New budget' }).first().click();
    await page.waitForURL('**/accounting/budgets/new');
    await expect(page.getByRole('heading', { level: 1, name: 'New budget' })).toBeVisible();
    await expect(field(page, 'Financial year')).toHaveValue(String(year.startYear));
    await expect(field(page, 'Budget period')).toHaveValue('monthly');
    await expect(page.getByText(`Financial year ${year.label}:`)).toBeVisible();

    // Nothing entered: the form says what is missing and sends nothing.
    await page.getByRole('button', { name: 'Create budget' }).click();
    await expect(page.getByText('Enter a name for the budget.')).toBeVisible();
    await expect(page.getByText('Add at least one account.')).toBeVisible();
    await expect(page).toHaveURL(/\/accounting\/budgets\/new$/);

    // Accounts: added out of order, shown income first then expenses, each by code.
    await pickFromCombobox(page, /^Add an income account$/, sales);
    await pickFromCombobox(page, /^Add an income account$/, interest);
    await pickFromCombobox(page, /^Add an expense account$/, rent);
    await pickFromCombobox(page, /^Add an expense account$/, materials);
    const grid = page.getByRole('table', { name: /Budget amounts per account and period/ });
    const order = ['Income', 'Total income', 'Expenses', 'Total expenses', 'Net profit/loss', interest, sales, materials, rent];
    expect(await rowOrder(grid, order)).toEqual(['Income', interest, sales, 'Total income', 'Expenses', materials, rent, 'Total expenses', 'Net profit/loss']);
    // An account already on the budget is offered but cannot be picked again.
    await page.getByRole('combobox', { name: /^Add an expense account$/ }).click();
    await page.getByPlaceholder('Type to search…').fill(rent);
    await expect(page.getByRole('listbox').getByRole('option').filter({ hasText: rent })).toContainText('already in the budget');
    await expect(page.getByRole('listbox').getByRole('option').filter({ hasText: rent })).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Escape');
    // Twelve monthly columns, labelled per account and month.
    await expect(grid.getByRole('columnheader', { name: p.month(0).label, exact: true })).toBeVisible();
    await expect(grid.getByRole('columnheader', { name: p.month(11).label, exact: true })).toBeVisible();
    const cell = (account: string, title: string) => page.getByLabel(`${account}, ${title}`, { exact: true });

    // An amount with three decimals is refused before anything is sent.
    await cell(sales, p.month(0).title).fill('12.345');
    await expect(page.getByText('Amounts marked in red are not valid.')).toBeVisible();
    await expect(cell(sales, p.month(0).title)).toHaveAttribute('aria-invalid', 'true');
    await cell(sales, p.month(0).title).fill('1,000');
    await expect(page.getByText('Amounts marked in red are not valid.')).toBeHidden();
    await expect(rowOf(grid, sales)).toContainText('₹1,000.00');

    // "Fill all periods with": rent with the Apply button, interest with Enter.
    await page.getByRole('button', { name: `Fill all periods of B${stamp}4 · ${rent}` }).click();
    await page.getByLabel('Fill all periods with').fill('100');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(cell(rent, p.month(11).title)).toHaveValue('100');
    await expect(rowOf(grid, rent)).toContainText('₹1,200.00');
    await page.getByRole('button', { name: `Fill all periods of B${stamp}1 · ${interest}` }).click();
    await page.getByLabel('Fill all periods with').fill('50');
    await page.getByLabel('Fill all periods with').press('Enter');
    await expect(cell(interest, p.month(5).title)).toHaveValue('50');
    // Section subtotals and net profit/loss (display only).
    await expect(rowOf(grid, 'Total income')).toContainText('₹1,050.00');
    await expect(rowOf(grid, 'Total income')).toContainText('₹1,600.00');
    await expect(rowOf(grid, 'Total expenses')).toContainText('₹1,200.00');
    await expect(rowOf(grid, 'Net profit/loss')).toContainText('₹950.00');
    await expect(rowOf(grid, 'Net profit/loss')).toContainText('₹400.00');

    // Arrow down moves to the same period of the next account, across sections.
    await cell(interest, p.month(0).title).focus();
    await page.keyboard.press('ArrowDown');
    await expect(cell(sales, p.month(0).title)).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(cell(materials, p.month(0).title)).toBeFocused();

    // Prefill from last year's actuals, increased by 10 % (worked out by the server).
    const adjust = field(page, 'Increase by % (optional)');
    const prefill = page.getByRole('button', { name: 'Prefill from last year’s actuals' });
    await adjust.fill('2000');
    await expect(page.getByText('Use a percentage from -100 to 1000.')).toBeVisible();
    await expect(prefill).toBeDisabled();
    await adjust.fill('10');
    await prefill.click();
    const replace = page.getByRole('alertdialog', { name: 'Replace the amounts with last year’s actuals?' });
    await replace.getByRole('button', { name: 'Replace amounts' }).click();
    await expect(replace).toBeHidden();
    await expect(page.getByText('Prefilled from actuals').first()).toBeVisible();
    await expect(cell(sales, p.month(0).title)).toHaveValue('2200.00');
    await expect(cell(sales, p.month(1).title)).toHaveValue('0.00');
    await expect(cell(rent, p.month(0).title)).toHaveValue('1100.00');
    await expect(cell(rent, p.month(1).title)).toHaveValue('0.00');
    await expect(cell(interest, p.month(0).title)).toHaveValue('0.00');
    await expect(cell(materials, p.month(0).title)).toHaveValue('0.00');

    // Half-yearly: changing the period asks first, then clears the amounts; two columns remain.
    await field(page, 'Budget period').selectOption('half_yearly');
    const change = page.getByRole('alertdialog', { name: 'Change the budget period?' });
    await change.getByRole('button', { name: 'Change period' }).click();
    await expect(change).toBeHidden();
    await expect(field(page, 'Budget period')).toHaveValue('half_yearly');
    await expect(grid.getByRole('columnheader', { name: p.h1.label, exact: true })).toBeVisible();
    await expect(grid.getByRole('columnheader', { name: p.h2.label, exact: true })).toBeVisible();
    await expect(grid.getByRole('columnheader', { name: p.month(0).label, exact: true })).toHaveCount(0);
    await expect(cell(sales, p.h1.title)).toHaveValue('');
    // With nothing entered the prefill runs without asking; last year's halves, +10 %.
    await prefill.click();
    await expect(cell(sales, p.h1.title)).toHaveValue('2200.00');
    await expect(cell(sales, p.h2.title)).toHaveValue('0.00');
    await expect(cell(rent, p.h1.title)).toHaveValue('1100.00');
    await cell(rent, p.h2.title).fill('1200');
    await cell(materials, p.h1.title).fill('300.50');
    await expect(rowOf(grid, 'Total expenses')).toContainText('₹1,400.50');
    await expect(rowOf(grid, 'Total expenses')).toContainText('₹2,600.50');
    await expect(rowOf(grid, 'Net profit/loss')).toContainText('-₹400.50');
    await field(page, 'Notes').fill('Plan made by the budgets end-to-end test');
    await expectAccessible(page, 'budget form');

    // A name already used (other case and spacing) is refused by the server on the Name field.
    await field(page, 'Name').fill(`  e2e budget ${stamp}   TAKEN `);
    await page.getByRole('button', { name: 'Create budget' }).click();
    await expect(page.getByText('A budget with this name already exists.')).toBeVisible();
    await expect(page).toHaveURL(/\/accounting\/budgets\/new$/);

    const name = `E2E Budget ${stamp}`;
    await field(page, 'Name').fill(name);
    await page.getByRole('button', { name: 'Create budget' }).click();
    await page.waitForURL(new RegExp(`/accounting/budgets/${UUID}$`));
    const id = page.url().split('/').pop() ?? '';
    made.push(id);
    await expect(page.getByText('Budget created').first()).toBeVisible();

    // ---- Budget vs Actuals (actuals from the ledger entries above)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name }).locator('xpath=..')).toContainText('Half-yearly');
    await expect(page.getByText(`Showing the full year ${year.label}.`)).toBeVisible();
    const table = page.getByRole('table', { name: 'Budget vs Actuals per account and period' });
    await expect(table.getByRole('columnheader', { name: p.h1.label, exact: true })).toBeVisible();
    await expect(table.getByRole('columnheader', { name: p.h2.label, exact: true })).toBeVisible();
    expect(await rowOrder(table, order)).toEqual(['Income', interest, sales, 'Total income', 'Expenses', materials, rent, 'Total expenses', 'Net profit/loss']);
    // Budget · Actual · Variance (with its meaning) · Var %, for each half and the total.
    await expect(rowOf(table, sales).getByRole('cell')).toHaveText([
      '₹2,200.00', '₹2,500.00', '₹300.00 (Favourable)', '+13.64%',
      '₹0.00', '₹0.00', '₹0.00 (On budget)', '—',
      '₹2,200.00', '₹2,500.00', '₹300.00 (Favourable)', '+13.64%',
    ]);
    await expect(rowOf(table, rent).getByRole('cell')).toHaveText([
      '₹1,100.00', '₹1,500.00', '₹400.00 (Unfavourable)', '+36.36%',
      '₹1,200.00', '₹0.00', '-₹1,200.00 (Favourable)', '-100.00%',
      '₹2,300.00', '₹1,500.00', '-₹800.00 (Favourable)', '-34.78%',
    ]);
    await expect(rowOf(table, interest).getByRole('cell')).toHaveText([
      '₹0.00', '₹0.00', '₹0.00 (On budget)', '—', '₹0.00', '₹0.00', '₹0.00 (On budget)', '—', '₹0.00', '₹0.00', '₹0.00 (On budget)', '—',
    ]);
    await expect(rowOf(table, 'Total expenses').getByRole('cell')).toHaveText([
      '₹1,400.50', '₹1,500.00', '₹99.50 (Unfavourable)', '+7.10%',
      '₹1,200.00', '₹0.00', '-₹1,200.00 (Favourable)', '-100.00%',
      '₹2,600.50', '₹1,500.00', '-₹1,100.50 (Favourable)', '-42.32%',
    ]);
    await expect(rowOf(table, 'Net profit/loss').getByRole('cell')).toHaveText([
      '₹799.50', '₹1,000.00', '₹200.50 (Favourable)', '+25.08%',
      '-₹1,200.00', '₹0.00', '₹1,200.00 (Favourable)', '+100.00%',
      '-₹400.50', '₹1,000.00', '₹1,400.50 (Favourable)', '+349.69%',
    ]);
    const netCard = page.getByRole('heading', { level: 2, name: 'Net profit/loss' }).locator('xpath=..');
    await expect(netCard).toContainText('₹1,000.00');
    await expect(netCard).toContainText('-₹400.50');
    await expect(netCard).toContainText('Favourable');
    await expect(page.getByRole('main')).toContainText('Plan made by the budgets end-to-end test');
    // The chart shows one section at a time; its figures are also in a table.
    await expect(page.locator('figcaption')).toHaveText('Expenses: budget and actual per period');
    const sections = page.getByRole('group', { name: 'Section shown in the chart' });
    await expect(sections.getByRole('radio', { name: 'Expenses' })).toBeChecked();
    await sections.locator('label').filter({ hasText: /^Income$/ }).click();
    await expect(sections.getByRole('radio', { name: 'Income' })).toBeChecked();
    await expect(page.locator('figcaption')).toHaveText('Income: budget and actual per period');
    await expect(page.getByRole('table', { name: 'Income: budget and actual per period' })).toBeAttached();
    // Arrow keys move between the sections (a native radio group).
    await sections.getByRole('radio', { name: 'Income' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(sections.getByRole('radio', { name: 'Expenses' })).toBeChecked();
    await page.keyboard.press('ArrowRight');
    await expect(sections.getByRole('radio', { name: 'Net profit/loss' })).toBeChecked();
    await expect(page.locator('figcaption')).toHaveText('Net profit/loss: budget and actual per period');
    await expectAccessible(page, 'budget vs actuals');

    // Only the first half: the totals cover the periods shown.
    await field(page, 'Periods shown').selectOption({ label: `${p.h1.label} only` });
    await expect(page.getByText(`Showing ${p.h1.title}.`)).toBeVisible();
    await expect(table.getByRole('columnheader', { name: p.h2.label, exact: true })).toHaveCount(0);
    await expect(rowOf(table, rent).getByRole('cell')).toHaveText([
      '₹1,100.00', '₹1,500.00', '₹400.00 (Unfavourable)', '+36.36%',
      '₹1,100.00', '₹1,500.00', '₹400.00 (Unfavourable)', '+36.36%',
    ]);
    await field(page, 'Periods shown').selectOption({ label: `Full year (${year.label})` });
    await expect(page.getByText(`Showing the full year ${year.label}.`)).toBeVisible();

    // ---- list, filtered by financial year
    await page.goto(`/accounting/budgets?fiscalYear=${String(year.startYear)}`);
    const listRow = page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
    await expect(listRow).toContainText(year.label);
    await expect(listRow).toContainText('Half-yearly');
    await expect(listRow).toContainText('₹2,200.00');
    await expect(listRow).toContainText('₹2,600.50');
    await expect(listRow).toContainText('-₹400.50');
    await expect(listRow.getByRole('cell').nth(3)).toHaveText('4');
    await expectAccessible(page, 'budgets list');

    // ---- edit: the saved figures come back; rename and change one amount
    await listRow.getByRole('link', { name, exact: true }).click();
    await page.waitForURL(`**/accounting/budgets/${id}`);
    await page.getByRole('link', { name: 'Edit' }).click();
    await page.waitForURL(`**/accounting/budgets/${id}/edit`);
    await expect(page.getByRole('heading', { level: 1, name: 'Edit budget' })).toBeVisible();
    await expect(field(page, 'Name')).toHaveValue(name);
    await expect(field(page, 'Budget period')).toHaveValue('half_yearly');
    await expect(cell(materials, p.h1.title)).toHaveValue('300.50');
    await expect(cell(rent, p.h2.title)).toHaveValue('1200.00');
    const renamed = `${name} revised`;
    await field(page, 'Name').fill(renamed);
    await cell(rent, p.h2.title).fill('1250');
    await page.getByRole('button', { name: 'Save budget' }).click();
    await page.waitForURL(`**/accounting/budgets/${id}`);
    await expect(page.getByText('Budget saved').first()).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: renamed })).toBeVisible();
    await expect(rowOf(table, rent).getByRole('cell').nth(8)).toHaveText('₹2,350.00');

    // ---- delete (asks first)
    await page.getByRole('button', { name: 'Delete' }).click();
    const confirm = page.getByRole('alertdialog', { name: `Delete the budget “${renamed}”?` });
    await confirm.getByRole('button', { name: 'Delete budget' }).click();
    await page.waitForURL(/\/accounting\/budgets$/);
    await expect(page.getByText('Budget deleted').first()).toBeVisible();
    await settle(page);
    await expect(page.getByRole('link', { name: renamed, exact: true })).toHaveCount(0);
    expect((await req.get(`/api/v1/budgets/${id}`)).status()).toBe(404);

    // The duplicate-name attempt above is answered 409 on purpose.
    expect(errors.filter((e) => !/status of 409/.test(e))).toEqual([]);
  });

  test('balance sheet accounts: the second checkbox adds asset, liability and equity sections; actuals are net movements and net profit stays profit and loss only', async ({ page }) => {
    test.setTimeout(240_000);
    const errors = trackErrors(page);
    const stamp = newStamp();
    const req = page.request;

    // ---- data: new accounts (nothing else posts to them) and this year's movements in the first month
    const fy = await apiGet<{ current: FiscalYear }>(req, '/budgets/fiscal-years');
    const year = fy.current;
    const acct = async (name: string, code: string, subtype: string) => (await apiPost<{ id: string }>(req, '/accounts', { name, code, subtype, description: 'Made by the budgets end-to-end test' })).id;
    const office = `E2E Bgt Office ${stamp}`;
    const equipment = `E2E Bgt Equipment ${stamp}`;
    const loan = `E2E Bgt Loan ${stamp}`;
    const capital = `E2E Bgt Capital ${stamp}`;
    await acct(office, `E${stamp}4`, 'expense');
    const equipmentId = await acct(equipment, `E${stamp}1`, 'fixed_asset');
    const loanId = await acct(loan, `E${stamp}2`, 'long_term_liability');
    const capitalId = await acct(capital, `E${stamp}3`, 'equity');
    const clearing = await acct(`E2E Bgt BS Clearing ${stamp}`, `E${stamp}9`, 'other_current_asset');
    const journal = (debit: string, credit: string, amount: string) =>
      apiPost(req, '/journals', { date: year.start, notes: 'Budgets end-to-end test (balance sheet)', lines: [{ accountId: debit, debit: amount }, { accountId: credit, credit: amount }] });
    await journal(clearing, capitalId, '5000'); // equity +5,000 (credit − debit)
    await journal(equipmentId, clearing, '3000'); // asset +3,000 (debit − credit)
    await journal(clearing, loanId, '2000'); // liability +2,000

    await page.goto('/accounting/budgets/new');
    await expect(page.getByRole('heading', { level: 1, name: 'New budget' })).toBeVisible();
    await field(page, 'Budget period').selectOption('yearly');
    const pnl = page.getByRole('checkbox', { name: 'Income and expense accounts' });
    const bs = page.getByRole('checkbox', { name: 'Asset, liability and equity accounts' });
    await expect(pnl).toBeChecked();
    await expect(bs).not.toBeChecked();
    await expect(page.getByRole('combobox', { name: /^Add an asset account$/ })).toHaveCount(0);
    await bs.check();
    await expect(bs).toBeChecked();
    await pickFromCombobox(page, /^Add an equity account$/, capital);
    await pickFromCombobox(page, /^Add a liability account$/, loan);
    await pickFromCombobox(page, /^Add an asset account$/, equipment);
    await pickFromCombobox(page, /^Add an expense account$/, office);

    const grid = page.getByRole('table', { name: /Budget amounts per account and period/ });
    const labels = ['Income', 'Total income', 'Expenses', 'Total expenses', 'Assets', 'Total assets', 'Liabilities', 'Total liabilities', 'Equity', 'Total equity', 'Net profit/loss', office, equipment, loan, capital];
    expect(await rowOrder(grid, labels)).toEqual([
      'Income', 'Total income', 'Expenses', office, 'Total expenses', 'Assets', equipment, 'Total assets', 'Liabilities', loan, 'Total liabilities', 'Equity', capital, 'Total equity', 'Net profit/loss',
    ]);
    const cell = (account: string) => page.getByLabel(`${account}, Financial year ${year.label}`, { exact: true });
    await cell(office).fill('1000');
    await cell(equipment).fill('2500');
    await cell(loan).fill('2500');
    await cell(capital).fill('4000');
    await expect(rowOf(grid, 'Total assets')).toContainText('₹2,500.00');
    await expect(rowOf(grid, 'Total equity')).toContainText('₹4,000.00');
    // Net profit/loss counts income and expenses only.
    await expect(rowOf(grid, 'Net profit/loss')).toContainText('-₹1,000.00');

    // Turning the balance sheet sections off asks first, because it removes their accounts; cancelled here.
    await bs.click();
    const remove = page.getByRole('alertdialog', { name: 'Remove the asset, liability and equity accounts?' });
    await remove.getByRole('button', { name: 'Cancel' }).click();
    await expect(remove).toBeHidden();
    await expect(bs).toBeChecked();
    await expect(cell(equipment)).toHaveValue('2500');
    await expectAccessible(page, 'budget form with balance sheet accounts');

    const name = `E2E Budget BS ${stamp}`;
    await field(page, 'Name').fill(name);
    await page.getByRole('button', { name: 'Create budget' }).click();
    await page.waitForURL(new RegExp(`/accounting/budgets/${UUID}$`));
    const id = page.url().split('/').pop() ?? '';
    made.push(id);

    // ---- Budget vs Actuals: assets debit − credit, liabilities and equity credit − debit; above / below budget, never favourable
    const table = page.getByRole('table', { name: 'Budget vs Actuals per account and period' });
    expect(await rowOrder(table, labels)).toEqual([
      'Income', 'Total income', 'Expenses', office, 'Total expenses', 'Assets', equipment, 'Total assets', 'Liabilities', loan, 'Total liabilities', 'Equity', capital, 'Total equity', 'Net profit/loss',
    ]);
    await expect(rowOf(table, equipment).getByRole('cell')).toHaveText(['₹2,500.00', '₹3,000.00', '₹500.00 (Above budget)', '+20.00%', '₹2,500.00', '₹3,000.00', '₹500.00 (Above budget)', '+20.00%']);
    await expect(rowOf(table, loan).getByRole('cell')).toHaveText(['₹2,500.00', '₹2,000.00', '-₹500.00 (Below budget)', '-20.00%', '₹2,500.00', '₹2,000.00', '-₹500.00 (Below budget)', '-20.00%']);
    await expect(rowOf(table, capital).getByRole('cell')).toHaveText(['₹4,000.00', '₹5,000.00', '₹1,000.00 (Above budget)', '+25.00%', '₹4,000.00', '₹5,000.00', '₹1,000.00 (Above budget)', '+25.00%']);
    await expect(rowOf(table, 'Net profit/loss').getByRole('cell')).toHaveText(['-₹1,000.00', '₹0.00', '₹1,000.00 (Favourable)', '+100.00%', '-₹1,000.00', '₹0.00', '₹1,000.00 (Favourable)', '+100.00%']);
    await expect(page.getByText(/actual is the net movement in the period from the ledger/)).toBeVisible();
    const assetsCard = page.getByRole('heading', { level: 2, name: 'Assets' }).locator('xpath=..');
    await expect(assetsCard).toContainText('₹3,000.00');
    const sections = page.getByRole('group', { name: 'Section shown in the chart' });
    await sections.locator('label').filter({ hasText: /^Liabilities$/ }).click();
    await expect(sections.getByRole('radio', { name: 'Liabilities' })).toBeChecked();
    await expect(page.locator('figcaption')).toHaveText('Liabilities: budget and actual per period');
    await expectAccessible(page, 'budget vs actuals with balance sheet accounts');

    // ---- edit: the saved lines tick the second checkbox; turning it off removes those accounts
    await page.getByRole('link', { name: 'Edit' }).click();
    await page.waitForURL(`**/accounting/budgets/${id}/edit`);
    await expect(bs).toBeChecked();
    await bs.click();
    await remove.getByRole('button', { name: 'Remove accounts' }).click();
    await expect(bs).not.toBeChecked();
    await expect(cell(equipment)).toHaveCount(0);
    await page.getByRole('button', { name: 'Save budget' }).click();
    await page.waitForURL(`**/accounting/budgets/${id}`);
    await expect(page.getByText('Budget saved').first()).toBeVisible();
    expect(await rowOrder(table, labels)).toEqual(['Income', 'Total income', 'Expenses', office, 'Total expenses', 'Net profit/loss']);
    await expect(page.getByRole('heading', { level: 2, name: 'Assets' })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test.describe('budgets for a viewer', () => {
  test.use({ storageState: authFile('viewer', '9001') });

  test('a viewer sees budgets and Budget vs Actuals but cannot create, edit or delete', async ({ page, playwright }) => {
    test.setTimeout(120_000);
    const errors = trackErrors(page);
    const admin = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL, storageState: authFile('admin', '9001') });
    const fy = await apiGet<{ current: FiscalYear }>(admin, '/budgets/fiscal-years');
    const expense = (await apiGet<{ id: string }[]>(admin, '/accounts?type=expense&active=true'))[0];
    expect(expense, 'an active expense account in organisation 9001').toBeDefined();
    const name = `E2E Budget viewer ${newStamp()}`;
    const budget = await apiPost<{ id: string }>(admin, '/budgets', { name, fiscalYear: fy.current.startYear, period: 'quarterly', lines: [{ accountId: expense.id, amounts: ['100', '200', '300', '400'] }] });

    try {
      await page.goto(`/accounting/budgets?fiscalYear=${String(fy.current.startYear)}`);
      await expect(page.getByRole('heading', { level: 1, name: 'Budgets' })).toBeVisible();
      const row = page.getByRole('row').filter({ has: page.getByRole('link', { name, exact: true }) });
      await expect(row).toContainText('Quarterly');
      await expect(row).toContainText('₹1,000.00');
      await expect(page.getByRole('link', { name: 'New budget' })).toHaveCount(0);

      await row.getByRole('link', { name, exact: true }).click();
      await page.waitForURL(`**/accounting/budgets/${budget.id}`);
      await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
      await expect(page.getByRole('table', { name: 'Budget vs Actuals per account and period' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);

      for (const path of ['/accounting/budgets/new', `/accounting/budgets/${budget.id}/edit`]) {
        await page.goto(path);
        await expect(page.getByRole('main').getByRole('alert').filter({ hasText: ACCESS_DENIED }), `${path} is refused`).toBeVisible();
      }
      // The backend refuses the change too.
      const res = await page.request.delete(`/api/v1/budgets/${budget.id}`, { headers: WRITE });
      expect(res.status()).toBe(403);
      expect(errors).toEqual([]);
    } finally {
      await apiDelete(admin, `/budgets/${budget.id}`);
      await admin.dispose();
    }
  });
});
