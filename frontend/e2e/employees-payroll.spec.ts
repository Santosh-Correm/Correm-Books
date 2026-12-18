import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { authFile, expectAccessible, field, settle, signIn, trackErrors } from './support';

/**
 * Employees and manual payroll, end to end in the browser (test organisation
 * 9001 only). Payroll is manual: every figure below is typed by the test; the
 * app only adds them up and posts what was entered.
 */
test.use({ storageState: authFile('admin', '9001') });
// The stored state is reused while its session is alive; otherwise sign in again.
test.beforeEach(async ({ page }) => {
  if ((await page.request.get('/api/v1/me')).status() !== 200) await signIn(page, '/dashboard', 'admin', '9001');
});

const WRITE = { 'X-App-Request': '1' };
const UUID = '[0-9a-f-]{36}';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newStamp = () => String(Date.now() % 1_000_000).padStart(6, '0');
const labelIn = (scope: Locator, name: string) => scope.getByLabel(new RegExp(`^\\s*${esc(name)}\\s*\\*?\\s*$`));
const headerOf = (page: Page) => page.getByRole('heading', { level: 1 }).locator('xpath=..');
const NOTICE = 'CORREM BOOKS does not calculate PF, ESI, professional tax or TDS and does not file statutory returns';

async function apiGet<T>(req: APIRequestContext, path: string): Promise<T> {
  const res = await req.get(`/api/v1${path}`);
  expect(res.ok(), `GET ${path} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}
async function apiPost<T>(req: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await req.post(`/api/v1${path}`, { data, headers: WRITE });
  expect(res.ok(), `POST ${path} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}

interface AccountOption { id: string; name: string; code: string | null; subtype: string }
interface Defaults { accounts: { expense: AccountOption[]; liability: AccountOption[]; payment: AccountOption[] }; suggested: { expenseAccountId: string | null } }
interface RunSummary { id: string; payrollNumber: string; periodStart: string }

const label = (a: { name: string; code: string | null }) => (a.code ? `${a.code} · ${a.name}` : a.name);
const iso = (d: Date) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthOf = (first: Date) => ({ start: iso(first), end: iso(new Date(first.getFullYear(), first.getMonth() + 1, 0)) });

/**
 * A period no approved or paid run starts after, so this test's run is the
 * newest posted run ("Copy from the last run" must pick it): the current month,
 * or the month after the newest posted run when that is later.
 */
async function freshPeriod(req: APIRequestContext) {
  const newest = async (status: string) => (await apiGet<RunSummary[]>(req, `/payroll-runs?status=${status}&sort=-periodStart&pageSize=1`)).at(0)?.periodStart ?? null;
  const starts = [await newest('approved'), await newest('paid')].filter((s): s is string => s !== null).sort();
  const today = new Date();
  let first = new Date(today.getFullYear(), today.getMonth(), 1);
  const latest = starts.at(-1);
  if (latest && latest >= iso(first)) {
    const [y, m] = latest.split('-').map(Number) as [number, number];
    first = new Date(y, m, 1); // the month after the newest posted run
  }
  const p = monthOf(first);
  const next = monthOf(new Date(first.getFullYear(), first.getMonth() + 1, 1));
  return { ...p, payDate: p.end, next };
}

test('an employee is added with a masked salary account, paid through a manual payroll run, and the run is voided', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const req = page.request;
  const firstName = 'E2E Pay';
  const lastName = `Kumar ${stamp}`;
  const name = `${firstName} ${lastName}`;

  // ---- accounts the run needs: CORREM BOOKS never invents them, so the test creates its own liability accounts
  const payable = await apiPost<AccountOption>(req, '/accounts', { name: `E2E Salaries Payable ${stamp}`, subtype: 'other_current_liability', description: 'Made by the payroll end-to-end test' });
  const deductionsAcct = await apiPost<AccountOption>(req, '/accounts', { name: `E2E Payroll Deductions ${stamp}`, subtype: 'other_current_liability', description: 'Made by the payroll end-to-end test' });
  const defaults = await apiGet<Defaults>(req, '/payroll-runs/defaults');
  const expense = defaults.accounts.expense.find((a) => a.id === defaults.suggested.expenseAccountId) ?? (await apiPost<AccountOption>(req, '/accounts', { name: `E2E Salaries ${stamp}`, subtype: 'expense' }));
  const bank = defaults.accounts.payment.find((a) => a.subtype === 'bank') ?? defaults.accounts.payment.find((a) => a.subtype === 'cash') ?? defaults.accounts.payment.at(0);
  expect(bank, 'a bank or cash account to pay from').toBeDefined();
  if (!bank) return;
  const period = await freshPeriod(req);

  // ---- employee form: checks before saving, write-only account number
  await page.goto('/employees');
  await expect(page.getByRole('heading', { level: 1, name: 'Employees' })).toBeVisible();
  await page.getByRole('link', { name: 'New employee' }).click();
  await page.waitForURL('**/employees/new');
  await field(page, 'First name').fill(firstName);
  await field(page, 'Last name').fill(lastName);
  await field(page, 'Department').fill('E2E Payroll');
  await field(page, 'PAN').fill('ABCDE1234F'); // 4th letter is not a holder type
  await field(page, 'Account holder name').fill(name);
  await field(page, 'Bank name').fill('E2E Bank');
  await field(page, 'IFSC').fill('eebk0001234'); // upper-cased when saved
  await field(page, 'Account number').fill('123456789012');
  await page.getByLabel('Standing pay component 1 amount in rupees').fill('30000');
  await page.getByRole('button', { name: 'Add deduction for Standing pay' }).click();
  await page.getByLabel('Standing pay component 2 name').fill('Salary advance recovery');
  await page.getByLabel('Standing pay component 2 amount in rupees').fill('1000');
  await page.getByRole('button', { name: 'Save employee' }).click();
  await expect(page.getByText('PAN must be 5 letters, 4 digits and a letter (the 4th letter is the holder type)')).toBeVisible();
  await field(page, 'PAN').fill('abcpk1234f');
  await page.getByRole('button', { name: 'Save employee' }).click();
  await page.waitForURL(new RegExp(`/employees/${UUID}$`));
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  const employeeUrl = page.url();
  const main = page.getByRole('main');
  await expect(main).toContainText('ABCPK1234F');
  await expect(main).toContainText('EEBK0001234');
  await expect(main).toContainText('ending in •••• 9012');
  await expect(main).not.toContainText('123456789012');
  await expect(main.getByRole('table', { name: `Standing monthly pay of ${name}` })).toContainText('29,000.00');
  await expectAccessible(page, 'employee detail');
  const { employeeNumber } = await apiGet<{ employeeNumber: string }>(req, `/employees/${employeeUrl.split('/').pop() ?? ''}`);

  // The edit form shows the stored number only as its last four digits
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await expect(page.getByText('Stored, ending in')).toBeAttached();
  await expect(page.getByRole('button', { name: 'Replace account number' })).toBeVisible();
  await expect(page.locator('input[value="123456789012"]')).toHaveCount(0);
  await page.getByRole('link', { name: 'Cancel', exact: true }).click();
  await page.waitForURL(employeeUrl);

  // CSV export: offered in the list's menu, and never includes PAN or bank numbers
  await page.goto('/employees');
  await page.getByRole('button', { name: 'More employee actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Export as CSV' })).toHaveAttribute('href', '/api/v1/employees/export');
  await page.keyboard.press('Escape');
  const csv = await (await req.get('/api/v1/employees/export')).text();
  expect(csv.startsWith('employeeNumber,name,department,designation,email,phone,dateOfJoining,status')).toBe(true);
  expect(csv).toContain(name);
  expect(csv).not.toContain('ABCPK1234F');
  expect(csv).not.toContain('123456789012');

  // A second employee (created through the API; the form is covered above)
  const other = await apiPost<{ id: string; employeeNumber: string; displayName: string }>(req, '/employees', {
    firstName: 'E2E Pay', lastName: `Second ${stamp}`, salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '20000' }],
  });

  // ---- a new payroll run, typed by hand
  await page.goto('/employees/payroll');
  await expect(page.getByRole('heading', { level: 1, name: 'Payroll' })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(NOTICE);
  await page.getByRole('link', { name: 'New payroll run' }).first().click();
  await page.waitForURL('**/employees/payroll/new');
  await settle(page);
  await expect(page.getByRole('main')).toContainText(NOTICE);
  await field(page, 'Period start').fill(period.start);
  await field(page, 'Period end').fill(period.end);
  await field(page, 'Pay date').fill(period.payDate);
  await field(page, 'Salary expense account').selectOption({ label: label(expense) });
  await field(page, 'Net pay payable account').selectOption({ label: label(payable) });
  await field(page, 'Deductions payable account').selectOption({ label: label(deductionsAcct) });
  // Nothing on the run yet: the form says so before anything is sent
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await expect(page.getByText('Add at least one employee')).toBeVisible();
  await field(page, 'Add employee').selectOption({ label: `${name} (${employeeNumber})` });
  await page.getByRole('button', { name: 'Add to run' }).click();
  await field(page, 'Add employee').selectOption({ label: `${other.displayName} (${other.employeeNumber})` });
  await page.getByRole('button', { name: 'Add to run' }).click();
  // Standing pay is the starting point; this month's overtime is typed in
  await expect(page.getByLabel(`${name} component 1 amount in rupees`)).toHaveValue('30000.00');
  await page.getByRole('button', { name: `Add earning for ${name}` }).click();
  await page.getByLabel(`${name} component 3 name`).fill('Overtime');
  await page.getByLabel(`${name} component 3 amount in rupees`).fill('1500.50');
  const preview = page.getByRole('group', { name: 'Run totals preview' });
  await expect(preview).toContainText('51,500.50');
  await expect(preview).toContainText('1,000.00');
  await expect(preview).toContainText('50,500.50');
  await page.getByRole('button', { name: 'Save as draft' }).click();
  await page.waitForURL(new RegExp(`/employees/payroll/${UUID}$`));
  const runUrl = page.url();
  await expect(headerOf(page)).toContainText('Draft');
  const runNumber = ((await page.getByRole('heading', { level: 1 }).textContent()) ?? '').trim();
  expect(runNumber).toMatch(/\S/);
  expect(runNumber).not.toBe('New payroll run');
  const totals = page.getByRole('region', { name: 'Run totals' });
  await expect(totals).toContainText('51,500.50');
  await expect(totals).toContainText('50,500.50');
  const byEmployee = page.getByRole('table', { name: `Pay by employee on ${runNumber}` });
  await expect(byEmployee.getByRole('row', { name: new RegExp(esc(name)) })).toContainText('30,500.50');
  await expectAccessible(page, 'draft payroll run');

  // ---- approve: one journal entry, exactly as entered
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  const approveDialog = page.getByRole('alertdialog', { name: `Approve ${runNumber}?` });
  await expect(approveDialog).toContainText('has not checked them against any statutory rule');
  await approveDialog.getByRole('button', { name: 'Approve and post' }).click();
  await expect(headerOf(page)).toContainText('Approved');
  await page.getByRole('tab', { name: 'Accounting entries' }).click();
  const approval = page.getByRole('tabpanel').getByRole('table', { name: /^Journal \d+$/ });
  await expect(approval).toHaveCount(1);
  await expect(approval.getByRole('row', { name: new RegExp(esc(expense.name)) })).toContainText('51,500.50');
  await expect(approval.getByRole('row', { name: new RegExp(esc(payable.name)) })).toContainText('50,500.50');
  await expect(approval.getByRole('row', { name: new RegExp(esc(deductionsAcct.name)) })).toContainText('1,000.00');

  // ---- the employee is now in use: deleting is refused (shown on the page), history links the run
  await page.goto(employeeUrl);
  await expect(page.getByRole('main')).toContainText('Payroll runs');
  await page.getByRole('button', { name: 'More employee actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog', { name: `Delete ${name}?` }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('Not deleted')).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Deactivate the employee instead.');
  await page.getByRole('tab', { name: 'Payroll history' }).click();
  await expect(page.getByRole('tabpanel').getByRole('link', { name: runNumber })).toHaveAttribute('href', new URL(runUrl).pathname);

  // ---- record the payment of net pay
  await page.goto(runUrl);
  await page.getByRole('button', { name: 'Record payment' }).click();
  const payDialog = page.getByRole('dialog', { name: `Record payment of ${runNumber}` });
  await expect(labelIn(payDialog, 'Payment date')).toHaveValue(period.payDate < iso(new Date()) ? iso(new Date()) : period.payDate);
  await labelIn(payDialog, 'Paid through').selectOption({ label: label(bank) });
  await labelIn(payDialog, 'Reference').fill(`E2E-NEFT-${stamp}`);
  await payDialog.getByRole('button', { name: 'Record payment' }).click();
  await expect(headerOf(page)).toContainText('Paid');
  await page.getByRole('tab', { name: 'Accounting entries' }).click();
  await expect(page.getByRole('tabpanel').getByRole('table', { name: /^Journal \d+$/ })).toHaveCount(2);

  // ---- printable pay statement and payroll summary, never called statutory
  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.getByRole('link', { name: `Pay statement of ${name}` }).click();
  await page.waitForURL(new RegExp(`/employees/payroll/${UUID}/statements/${UUID}$`));
  const statement = page.getByRole('article', { name: 'Pay statement' });
  await expect(statement).toContainText(name);
  await expect(statement).toContainText('Overtime');
  await expect(statement).toContainText('Salary advance recovery');
  await expect(statement).toContainText('31,500.50');
  await expect(statement).toContainText('30,500.50');
  await expect(statement).toContainText('This is not a statutory payslip or return');
  await expect(statement).toContainText('Paid on');
  await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
  await expectAccessible(page, 'pay statement');
  await page.goto(`${runUrl}/summary`);
  const summary = page.getByRole('article', { name: 'Payroll summary' });
  await expect(summary.getByRole('row', { name: new RegExp(esc(other.displayName)) })).toContainText('20,000.00');
  await expect(summary.getByRole('row', { name: /^Total \(2 employees\)/ })).toContainText('50,500.50');
  await expect(summary).toContainText('This is not a statutory payslip or return');
  await expectAccessible(page, 'payroll summary');

  // ---- "Copy from the last run": this run, for the month after, with its figures
  await page.goto('/employees/payroll/new');
  await settle(page);
  await page.getByRole('button', { name: 'Copy from the last run' }).click();
  await expect(page.getByText(new RegExp(`Copied 2 employees and their figures from ${esc(runNumber)}`))).toBeVisible();
  await expect(field(page, 'Period start')).toHaveValue(period.next.start);
  await expect(field(page, 'Period end')).toHaveValue(period.next.end);
  await expect(field(page, 'Net pay payable account')).toHaveValue(payable.id);
  await expect(page.getByLabel(`${name} component 3 name`)).toHaveValue('Overtime');
  await expect(page.getByLabel(`${name} component 3 amount in rupees`)).toHaveValue('1500.50');
  await expect(page.getByRole('group', { name: 'Run totals preview' })).toContainText('50,500.50');
  // "Load active employees" adds the rest of the active employees, never twice
  await page.getByRole('button', { name: 'Load active employees' }).click();
  await expect(page.getByRole('region', { name: new RegExp(esc(name)) })).toHaveCount(1);
  // Leave without saving
  await page.getByRole('link', { name: 'Cancel', exact: true }).click();
  await page.getByRole('alertdialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Leave page' }).click();
  await page.waitForURL('**/employees/payroll');

  // ---- void: the payment and then the approval are reversed
  await page.goto(runUrl);
  await page.getByRole('button', { name: 'More payroll run actions' }).click();
  await page.getByRole('menuitem', { name: 'Void' }).click();
  const voidDialog = page.getByRole('alertdialog', { name: `Void ${runNumber}?` });
  await labelIn(voidDialog, 'Reason').fill('E2E test run');
  await voidDialog.getByRole('button', { name: 'Void run' }).click();
  await expect(headerOf(page)).toContainText('Void');
  await expect(page.getByRole('main')).toContainText('E2E test run');
  await page.getByRole('tab', { name: 'Accounting entries' }).click();
  await expect(page.getByRole('tabpanel').getByRole('table', { name: /^Journal \d+$/ })).toHaveCount(4);
  await expect(page.getByRole('tabpanel')).toContainText('reversal');

  // ---- clean up: deactivate both employees (they stay on record with their payroll history)
  await page.goto(employeeUrl);
  await page.getByRole('button', { name: 'More employee actions' }).click();
  await page.getByRole('menuitem', { name: 'Deactivate' }).click();
  await page.getByRole('alertdialog', { name: `Deactivate ${name}?` }).getByRole('button', { name: 'Deactivate' }).click();
  await expect(headerOf(page)).toContainText('Inactive');
  const otherNow = await apiGet<{ version: number }>(req, `/employees/${other.id}`);
  await apiPost(req, `/employees/${other.id}/deactivate`, { version: otherNow.version });

  // The only failed request is the refused delete (409), which the page showed as "Not deleted".
  expect(errors).toEqual(['Failed to load resource: the server responded with a status of 409 (Conflict)']);
});

test('a never-used employee can be deleted; a draft run can be edited and deleted', async ({ page }) => {
  test.setTimeout(120_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const req = page.request;
  const emp = await apiPost<{ id: string; displayName: string }>(req, '/employees', { firstName: 'E2E Temp', lastName: `Delete ${stamp}` });
  await page.goto(`/employees/${emp.id}`);
  await expect(page.getByRole('main')).toContainText('Not used yet');
  await page.getByRole('button', { name: 'More employee actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog', { name: `Delete ${emp.displayName}?` }).getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL('**/employees');
  expect((await req.get(`/api/v1/employees/${emp.id}`)).status()).toBe(404);

  // A draft run: edited (period moved), then deleted
  const payable = await apiPost<{ id: string }>(req, '/accounts', { name: `E2E Draft Payable ${stamp}`, subtype: 'other_current_liability' });
  const defaults = await apiGet<Defaults>(req, '/payroll-runs/defaults');
  const expenseId = defaults.suggested.expenseAccountId ?? defaults.accounts.expense.at(0)?.id;
  expect(expenseId).toBeDefined();
  const worker = await apiPost<{ id: string; version: number }>(req, '/employees', { firstName: 'E2E Draft', lastName: `Worker ${stamp}` });
  const draft = await apiPost<{ id: string; payrollNumber: string }>(req, '/payroll-runs', {
    periodStart: '2026-01-01', periodEnd: '2026-01-31', payDate: '2026-01-31', expenseAccountId: expenseId, payableAccountId: payable.id,
    lines: [{ employeeId: worker.id, components: [{ kind: 'earning', name: 'Basic', amount: '1000' }] }],
  });
  await page.goto(`/employees/payroll/${draft.id}`);
  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await page.waitForURL(`**/employees/payroll/${draft.id}/edit`);
  await field(page, 'Period end').fill('2026-01-15');
  await field(page, 'Pay date').fill('2026-01-16');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForURL(`**/employees/payroll/${draft.id}`);
  await expect(page.getByRole('main')).toContainText('15 Jan 2026');
  await page.getByRole('button', { name: 'More payroll run actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog', { name: `Delete ${draft.payrollNumber}?` }).getByRole('button', { name: 'Delete' }).click();
  await page.waitForURL('**/employees/payroll');
  expect((await req.get(`/api/v1/payroll-runs/${draft.id}`)).status()).toBe(404);
  expect((await req.delete(`/api/v1/employees/${worker.id}`, { headers: WRITE })).status()).toBe(204);
  expect(errors).toEqual([]);
});

for (const role of ['staff', 'viewer'] as const) {
  test.describe(role, () => {
    test.use({ storageState: authFile(role, '9001') });
    test.beforeEach(async ({ page }) => {
      if ((await page.request.get('/api/v1/me')).status() !== 200) await signIn(page, '/dashboard', role, '9001');
    });

    test(`${role} cannot open employees or payroll (confidential), in the browser or the API`, async ({ page }) => {
      const errors = trackErrors(page);
      for (const path of ['/employees', '/employees/new', '/employees/payroll', '/employees/payroll/new']) {
        await page.goto(path);
        await expect(page.getByText('You do not have access to this')).toBeVisible();
      }
      expect((await page.request.get('/api/v1/employees')).status()).toBe(403);
      expect((await page.request.get('/api/v1/payroll-runs')).status()).toBe(403);
      expect((await page.request.get('/api/v1/employees/export')).status()).toBe(403);
      expect(errors).toEqual([]);
    });
  });
}
