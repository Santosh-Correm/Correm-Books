import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { authFile, expectAccessible, field, settle, signIn, trackErrors } from './support';

/**
 * Statutory payroll deductions, end to end in the browser (test organisation
 * 9002 only, so the manual payroll spec in 9001 is not affected). Every rate,
 * ceiling and slab below is an arbitrary test figure typed by the test — none
 * is a real statutory rate, and CORREM BOOKS has none built in. The settings
 * are switched off again in a `finally`.
 */
test.use({ storageState: authFile('admin', '9002') });
test.beforeEach(async ({ page }) => {
  if ((await page.request.get('/api/v1/me')).status() !== 200) await signIn(page, '/dashboard', 'admin', '9002');
});

const WRITE = { 'X-App-Request': '1' };
const UUID = '[0-9a-f-]{36}';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newStamp = () => String(Date.now() % 1_000_000).padStart(6, '0');
const headerOf = (page: Page) => page.getByRole('heading', { level: 1 }).locator('xpath=..');
const CONFIRMATION = "I confirm these rates, ceilings and slabs are our organisation's own and have been checked by us or our tax adviser. CORREM BOOKS does not verify them.";

async function api<T>(req: APIRequestContext, method: 'GET' | 'POST' | 'PUT', path: string, data?: unknown): Promise<T> {
  const res = await req.fetch(`/api/v1${path}`, { method, ...(data === undefined ? {} : { data }), headers: method === 'GET' ? {} : WRITE });
  expect(res.ok(), `${method} ${path} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}

interface Settings {
  version: number;
  pfPayableAccountId: string | null; esiPayableAccountId: string | null; ptPayableAccountId: string | null; tdsPayableAccountId: string | null; employerContributionAccountId: string | null;
  [key: string]: unknown;
}
interface AccountOption { id: string; name: string; code: string | null; subtype: string }
interface Defaults { accounts: { expense: AccountOption[]; liability: AccountOption[] }; suggested: { expenseAccountId: string | null } }
const label = (a: { name: string; code: string | null }) => (a.code ? `${a.code} · ${a.name}` : a.name);
const iso = (d: Date) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Switches every statutory deduction off again (the accounts chosen are kept, which changes nothing while off). */
async function switchOff(req: APIRequestContext) {
  const s = await api<Settings>(req, 'GET', '/payroll/statutory-settings');
  await api(req, 'PUT', '/payroll/statutory-settings', {
    version: s.version, pfEnabled: false, pfEmployeeRate: null, pfEmployerRate: null, pfWageCeiling: null, esiEnabled: false, esiEmployeeRate: null, esiEmployerRate: null, esiWageLimit: null,
    ptEnabled: false, tdsEnabled: false, pfPayableAccountId: s.pfPayableAccountId, esiPayableAccountId: s.esiPayableAccountId, ptPayableAccountId: s.ptPayableAccountId,
    tdsPayableAccountId: s.tdsPayableAccountId, employerContributionAccountId: s.employerContributionAccountId, ptSlabs: [],
  });
}

test('statutory deductions: settings you enter and confirm, calculated on a run, posted on approval and summarised', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = trackErrors(page);
  const req = page.request;
  const stamp = newStamp();
  const now = new Date();
  const period = { start: iso(new Date(now.getFullYear(), now.getMonth(), 1)), end: iso(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
  const month = now.toLocaleString('en-GB', { month: 'long' });
  await switchOff(req); // start from "everything off", whatever an earlier run left

  try {
    // ---- the settings page: nothing built in, nothing verified
    await page.goto('/employees/payroll/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Payroll settings' })).toBeVisible();
    const main = page.getByRole('main');
    await expect(main).toContainText('Not verified as compliant');
    await expect(main).toContainText('Nothing is built in: CORREM BOOKS has no PF, ESI or professional tax rates of its own');
    await expect(field(page, 'Employee PF rate (%)')).toHaveValue('');
    await expect(field(page, 'Employee ESI rate (%)')).toHaveValue('');
    await expectAccessible(page, 'payroll settings');

    // Default accounts: created once, reused after
    await page.getByRole('button', { name: 'Create default accounts' }).click();
    await expect(page.getByRole('status').filter({ hasText: /default accounts|Created/ })).toBeVisible();
    await expect(field(page, 'PF payable account')).not.toHaveValue('');
    await expect(field(page, 'ESI payable account')).not.toHaveValue('');
    await expect(field(page, 'Professional tax payable account')).not.toHaveValue('');
    await expect(field(page, 'Employer contributions expense account')).not.toHaveValue('');

    // Test figures (not real rates)
    await page.getByRole('switch', { name: 'Deduct provident fund (PF)' }).click();
    await field(page, 'Employee PF rate (%)').fill('10');
    await field(page, 'Employer PF rate (%)').fill('11');
    await field(page, 'PF wage ceiling (₹ a month)').fill('20000');
    await page.getByRole('switch', { name: "Deduct Employees' State Insurance (ESI)" }).click();
    await field(page, 'Employee ESI rate (%)').fill('1');
    await field(page, 'Employer ESI rate (%)').fill('3');
    await field(page, 'ESI gross pay limit (₹ a month)').fill('25000');
    await page.getByRole('switch', { name: 'Deduct professional tax' }).click();
    // Each click adds one row; wait for it before the next so neither click lands mid-render.
    await page.getByRole('button', { name: 'Add slab' }).click();
    await expect(page.getByLabel('Slab 1 state')).toBeVisible();
    await page.getByRole('button', { name: 'Add slab' }).click();
    await expect(page.getByLabel('Slab 2 state')).toBeVisible();
    // Entered out of order: the page puts each state's slabs in ascending order when saving.
    await page.getByLabel('Slab 1 state').selectOption('27');
    await page.getByLabel('Slab 1 gross from in rupees').fill('10000');
    await page.getByLabel('Slab 1 monthly amount in rupees').fill('150');
    await page.getByLabel('Slab 1 special month').selectOption({ label: month });
    await page.getByLabel('Slab 1 special amount in rupees').fill('250');
    await page.getByLabel('Slab 2 state').selectOption('27');
    await page.getByLabel('Slab 2 gross from in rupees').fill('0');
    await page.getByLabel('Slab 2 gross to in rupees').fill('9999.99');
    await page.getByLabel('Slab 2 monthly amount in rupees').fill('0');
    await page.getByRole('switch', { name: 'Deduct TDS on salary' }).click();

    // Not without the confirmation
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Tick the confirmation to save settings with anything switched on')).toBeVisible();
    await page.getByRole('checkbox', { name: CONFIRMATION }).click();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(main).toContainText(/Last confirmed by .+ on /);
    await expect(page.getByLabel('Slab 1 gross from in rupees')).toHaveValue('0.00');
    await expect(page.getByLabel('Slab 2 gross from in rupees')).toHaveValue('10000.00');
    await expect(page.getByRole('checkbox', { name: CONFIRMATION })).not.toBeChecked();
    const saved = await api<Settings>(req, 'GET', '/payroll/statutory-settings');
    expect(saved).toMatchObject({ pfEnabled: true, esiEnabled: true, ptEnabled: true, tdsEnabled: true, pfEmployeeRate: '10', confirmedAt: expect.any(String) });
    const liabilities = (await api<{ accountOptions: { liability: AccountOption[]; expense: AccountOption[] } }>(req, 'GET', '/payroll/statutory-settings')).accountOptions;
    const nameOf = (id: string | null) => [...liabilities.liability, ...liabilities.expense].find((a) => a.id === id)?.name ?? '';

    // ---- an employee the deductions apply to (standing pay through the API; the form is checked below)
    const emp = await api<{ id: string; displayName: string; employeeNumber: string }>(req, 'POST', '/employees', {
      firstName: 'E2E Statutory', lastName: `Rao ${stamp}`, workState: '27', pfApplicable: true, uan: '100200300400', esiApplicable: true, esiNumber: '1234567890', ptApplicable: true, monthlyTds: '500',
      salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '15000', pfWage: true }, { kind: 'earning', name: 'HRA', amount: '5000' }],
    });
    await page.goto(`/employees/${emp.id}`);
    const statutoryCard = page.getByRole('main');
    await expect(statutoryCard).toContainText('100200300400');
    await expect(statutoryCard).toContainText('Counts toward PF wages');
    await page.getByRole('link', { name: 'Edit', exact: true }).click();
    await expect(page.getByRole('checkbox', { name: 'PF applies to this employee' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Standing pay component 1 counts toward PF wages' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Standing pay component 2 counts toward PF wages' })).not.toBeChecked();
    await field(page, 'UAN').fill('12345');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('UAN is 12 digits')).toBeVisible();
    await field(page, 'UAN').fill('100200300400');
    await expectAccessible(page, 'employee form with statutory details');
    await page.getByRole('link', { name: 'Cancel', exact: true }).click();
    const leave = page.getByRole('alertdialog', { name: 'Leave without saving?' });
    if (await leave.isVisible().catch(() => false)) await leave.getByRole('button', { name: 'Leave page' }).click();

    // ---- a run: statutory rows are worked out when it is saved
    const payable = await api<AccountOption>(req, 'POST', '/accounts', { name: `E2E Statutory Salaries Payable ${stamp}`, subtype: 'other_current_liability', description: 'Made by the statutory payroll end-to-end test' });
    const defaults = await api<Defaults>(req, 'GET', '/payroll-runs/defaults');
    const expense = defaults.accounts.expense.find((a) => a.id === defaults.suggested.expenseAccountId) ?? (await api<AccountOption>(req, 'POST', '/accounts', { name: `E2E Statutory Salaries ${stamp}`, subtype: 'expense' }));
    await page.goto('/employees/payroll/new');
    await settle(page);
    await expect(page.getByRole('main')).toContainText('are switched on: they are worked out when you save');
    await field(page, 'Period start').fill(period.start);
    await field(page, 'Period end').fill(period.end);
    await field(page, 'Pay date').fill(period.end);
    await field(page, 'Salary expense account').selectOption({ label: label(expense) });
    await field(page, 'Net pay payable account').selectOption({ label: label(payable) });
    await field(page, 'Add employee').selectOption({ label: `${emp.displayName} (${emp.employeeNumber})` });
    await page.getByRole('button', { name: 'Add to run' }).click();
    await expect(page.getByRole('checkbox', { name: `${emp.displayName} component 1 counts toward PF wages` })).toBeChecked();
    await page.getByRole('button', { name: 'Save as draft' }).click();
    await page.waitForURL(new RegExp(`/employees/payroll/${UUID}$`));
    const runUrl = page.url();
    const runId = runUrl.split('/').pop() ?? '';
    // Read the number only once the run page has replaced the form's heading.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^PAY-\d+$/);
    const runNumber = ((await page.getByRole('heading', { level: 1 }).textContent()) ?? '').trim();
    // Test figures: gross 20,000; PF on 15,000 at 10% / 11%; ESI on 20,000 at 1% / 3%; PT special month 250; TDS 500.
    const totals = page.getByRole('region', { name: 'Run totals' });
    await expect(totals).toContainText('20,000.00');
    await expect(totals).toContainText('2,450.00');
    await expect(totals).toContainText('17,550.00');
    await expect(totals).toContainText('2,250.00');
    const statutoryTable = page.getByRole('table', { name: `Statutory deductions on ${runNumber}` });
    await expect(statutoryTable.getByRole('row', { name: /Provident fund/ })).toContainText('1,500.00');
    await expect(statutoryTable.getByRole('row', { name: /Provident fund/ })).toContainText('1,650.00');
    await expect(statutoryTable.getByRole('row', { name: /State Insurance/ })).toContainText('600.00');
    await expect(statutoryTable.getByRole('row', { name: /Professional tax/ })).toContainText('250.00');
    await expect(page.getByRole('main')).toContainText("Calculated from your organisation's payroll settings (rates entered by you). Not verified as statutorily compliant.");
    await expectAccessible(page, 'draft run with statutory deductions');

    // ---- the settings change: the draft must be recalculated before it can be approved
    const current = await api<Settings>(req, 'GET', '/payroll/statutory-settings');
    const keys = ['version', 'pfEnabled', 'pfEmployeeRate', 'pfEmployerRate', 'pfWageCeiling', 'esiEnabled', 'esiEmployeeRate', 'esiEmployerRate', 'esiWageLimit', 'ptEnabled', 'tdsEnabled',
      'pfPayableAccountId', 'esiPayableAccountId', 'ptPayableAccountId', 'tdsPayableAccountId', 'employerContributionAccountId', 'ptSlabs'];
    await api(req, 'PUT', '/payroll/statutory-settings', { ...Object.fromEntries(keys.map((k) => [k, current[k]])), confirm: true });
    await page.reload();
    await expect(page.getByText('Payroll settings changed since this run was calculated')).toBeVisible();
    await page.getByRole('button', { name: 'Recalculate statutory deductions' }).first().click();
    await expect(page.getByText('Payroll settings changed since this run was calculated')).toHaveCount(0);

    // ---- the pay statement shows each statutory line, marked as calculated, and never claims compliance
    await page.getByRole('link', { name: `Pay statement of ${emp.displayName}` }).click();
    const statement = page.getByRole('article', { name: 'Pay statement' });
    await expect(statement.getByRole('row', { name: /Provident fund \(employee share\)/ })).toContainText('1,500.00');
    await expect(statement.getByRole('row', { name: /TDS on salary/ })).toContainText('500.00');
    await expect(statement).toContainText('Not verified as compliant');
    await expect(statement).toContainText('Employer PF (not deducted from pay)');
    await expect(statement).toContainText('This is not a statutory payslip or return');
    await expectAccessible(page, 'pay statement with statutory deductions');

    // ---- approve: one balanced entry with the statutory payables and the employer cost
    await page.goto(runUrl);
    await page.getByRole('button', { name: 'Approve', exact: true }).click();
    const dialog = page.getByRole('alertdialog', { name: `Approve ${runNumber}?` });
    await expect(dialog).toContainText('has not checked them against any statutory rule');
    await dialog.getByRole('button', { name: 'Approve and post' }).click();
    await expect(headerOf(page)).toContainText('Approved');
    await page.getByRole('tab', { name: 'Accounting entries' }).click();
    const journal = page.getByRole('tabpanel').getByRole('table', { name: /^Journal \d+$/ });
    await expect(journal).toHaveCount(1);
    await expect(journal.getByRole('row', { name: new RegExp(esc(expense.name)) })).toContainText('20,000.00');
    await expect(journal.getByRole('row', { name: new RegExp(esc(payable.name)) })).toContainText('17,550.00');
    await expect(journal.getByRole('row', { name: new RegExp(esc(nameOf(saved.pfPayableAccountId))) })).toContainText('3,150.00');
    await expect(journal.getByRole('row', { name: new RegExp(esc(nameOf(saved.esiPayableAccountId))) })).toContainText('800.00');
    await expect(journal.getByRole('row', { name: new RegExp(esc(nameOf(saved.ptPayableAccountId))) })).toContainText('250.00');
    await expect(journal.getByRole('row', { name: new RegExp(esc(nameOf(saved.employerContributionAccountId))) })).toContainText('2,250.00');

    // ---- the statutory summary for the period, and its CSV
    await page.goto(`/employees/payroll/statutory-summary?from=${period.start}&to=${period.end}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Statutory deductions summary' })).toBeVisible();
    const summaryRow = page.getByRole('row', { name: new RegExp(esc(emp.displayName)) });
    await expect(summaryRow).toContainText('15,000.00');
    await expect(summaryRow).toContainText('1,650.00');
    await expect(summaryRow).toContainText('100200300400');
    await expect(page.getByRole('main')).toContainText('Not verified as compliant');
    const exportLink = page.getByRole('link', { name: 'Export as CSV' });
    await expect(exportLink).toHaveAttribute('href', `/api/v1/payroll/statutory-summary/export?from=${period.start}&to=${period.end}`);
    const csv = await (await req.get(`/api/v1/payroll/statutory-summary/export?from=${period.start}&to=${period.end}`)).text();
    expect(csv.startsWith('employeeNumber,name,uan,esiNumber,runs,pfWages,pfEmployee,pfEmployer')).toBe(true);
    expect(csv).toContain(emp.employeeNumber);
    expect(csv).toContain('Not verified as statutorily compliant');
    await expectAccessible(page, 'statutory summary');

    // ---- clean up: void the run (its posting is reversed) and deactivate the employee
    await page.goto(runUrl);
    await page.getByRole('button', { name: 'More payroll run actions' }).click();
    await page.getByRole('menuitem', { name: 'Void' }).click();
    const voidDialog = page.getByRole('alertdialog', { name: `Void ${runNumber}?` });
    await voidDialog.getByLabel(/Reason/).fill('E2E statutory test run');
    await voidDialog.getByRole('button', { name: 'Void run' }).click();
    await expect(headerOf(page)).toContainText('Void');
    const empNow = await api<{ version: number }>(req, 'GET', `/employees/${emp.id}`);
    await api(req, 'POST', `/employees/${emp.id}/deactivate`, { version: empNow.version });
    expect(runId).toMatch(new RegExp(`^${UUID}$`));
  } finally {
    await switchOff(req);
  }
  expect(errors).toEqual([]);
});

for (const role of ['staff', 'viewer'] as const) {
  test.describe(role, () => {
    test.use({ storageState: authFile(role, '9001') });
    test.beforeEach(async ({ page }) => {
      if ((await page.request.get('/api/v1/me')).status() !== 200) await signIn(page, '/dashboard', role, '9001');
    });

    test(`${role} cannot open the payroll settings or the statutory summary`, async ({ page }) => {
      const errors = trackErrors(page);
      for (const path of ['/employees/payroll/settings', '/employees/payroll/statutory-summary']) {
        await page.goto(path);
        await expect(page.getByText('You do not have access to this')).toBeVisible();
      }
      expect((await page.request.get('/api/v1/payroll/statutory-settings')).status()).toBe(403);
      expect((await page.request.get('/api/v1/payroll/statutory-summary?from=2026-01-01&to=2026-12-31')).status()).toBe(403);
      expect((await page.request.post('/api/v1/payroll/statutory-settings/default-accounts', { headers: WRITE })).status()).toBe(403);
      expect(errors).toEqual([]);
    });
  });
}
