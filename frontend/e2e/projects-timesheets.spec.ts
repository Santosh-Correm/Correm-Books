import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { authFile, expectAccessible, field, pickFromCombobox, settle, trackErrors } from './support';

test.use({ storageState: authFile('admin', '9001') });

const WRITE = { 'X-App-Request': '1' };
const UUID = '[0-9a-f-]{36}';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const newStamp = () => String(Date.now() % 1_000_000).padStart(6, '0');
const labelIn = (scope: Locator, name: string) => scope.getByLabel(new RegExp(`^\\s*${esc(name)}\\s*\\*?\\s*$`));

async function apiPost<T>(req: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await req.post(`/api/v1${path}`, { data, headers: WRITE });
  expect(res.ok(), `POST ${path} → ${String(res.status())}: ${await res.text()}`).toBe(true);
  return ((await res.json()) as { data: T }).data;
}

interface Employee { id: string; employeeNumber: string; displayName: string }
interface ProjectRef { id: string; tasks: { id: string; name: string }[] }

/** A customer and an employee for the test (Projects needs both; neither is under test here). */
async function seed(page: Page, stamp: string) {
  const customerName = `E2E Proj Customer ${stamp}`;
  const customer = await apiPost<{ id: string }>(page.request, '/customers', { displayName: customerName, gstTreatment: 'consumer', placeOfSupply: '29' });
  const employee = await apiPost<Employee>(page.request, '/employees', { firstName: 'E2E Asha', lastName: `Rao ${stamp}` });
  return { customerName, customerId: customer.id, employee };
}

/** Local calendar dates, as the app's date fields use them. */
const iso = (d: Date) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const mondayOf = (d: Date) => { const m = new Date(d); m.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return m; };
const hm = (minutes: number) => `${String(Math.floor(minutes / 60))}:${String(minutes % 60).padStart(2, '0')}`;

test('a task-hours project is created, time is logged, invoiced to a draft in Sales, and the project is cloned', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const { customerName, employee } = await seed(page, stamp);
  const name = `E2E Website ${stamp}`;

  // ---- list → new project
  await page.goto('/projects');
  await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
  await settle(page);
  await expectAccessible(page, 'projects list');
  await page.getByRole('link', { name: 'New project' }).first().click();
  await page.waitForURL('**/projects/new');
  await settle(page);

  // Required details are checked before anything is sent
  await page.getByRole('radio', { name: /^Based on project hours/ }).check();
  await page.getByRole('button', { name: 'Save project' }).click();
  await expect(page.getByText('Some details need attention. They are marked below.')).toBeVisible();
  await expect(page.getByText('Enter the project name')).toBeVisible();
  await expect(page.getByText('Choose the customer the project is for')).toBeVisible();
  await expect(page.getByText('Enter the hourly rate, more than zero with up to 4 decimals')).toBeVisible();

  await field(page, 'Project name').fill(name);
  await field(page, 'Project code').fill(`W-${stamp}`);
  await pickFromCombobox(page, /^Customer/, customerName);
  // Zoho's four billing methods, with plain-language help
  for (const m of ['Fixed cost for project', 'Based on project hours', 'Based on task hours', 'Based on staff hours']) await expect(page.getByRole('radio', { name: new RegExp(`^${m}`) })).toBeVisible();
  await page.getByRole('radio', { name: /^Based on task hours/ }).check();
  await field(page, 'Budget').selectOption('hours');
  await field(page, 'Budgeted hours').fill('10');
  await expect(page.getByText('10 h (10:00)')).toBeVisible();
  await page.getByRole('button', { name: 'Add task' }).click();
  await page.getByLabel('Task 1 name').fill('Design');
  await page.getByLabel('Task 1 rate per hour').fill('1500');
  await page.getByRole('button', { name: 'Add task' }).click();
  await page.getByLabel('Task 2 name').fill('Internal review');
  await page.getByRole('checkbox', { name: 'Task 2 billable' }).click();
  await field(page, 'Add staff member').selectOption(employee.id);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Staff of the project' })).toContainText(employee.displayName);
  await expectAccessible(page, 'new project form');
  await page.getByRole('button', { name: 'Save project' }).click();
  await page.waitForURL(new RegExp(`/projects/${UUID}$`));
  const projectId = page.url().split('/').pop() ?? '';
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(`W-${stamp} · ${customerName} · Based on task hours`);
  await settle(page);

  // ---- log time (dialog): a duration over 24 hours is refused before sending
  await page.getByRole('button', { name: 'Log time' }).first().click();
  let dialog = page.getByRole('dialog', { name: 'Log time' });
  await expect(labelIn(dialog, 'Project')).toHaveValue(projectId);
  await expect(labelIn(dialog, 'Date')).toHaveValue(iso(new Date()));
  await labelIn(dialog, 'Task').selectOption({ label: 'Design' });
  await labelIn(dialog, 'Staff').selectOption(employee.id);
  await labelIn(dialog, 'Time spent').fill('25:00');
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog.getByText('One entry cannot be more than 24 hours')).toBeVisible();
  await labelIn(dialog, 'Time spent').fill('1:30');
  await expect(dialog.getByText('1 h 30 min (1:30)')).toBeVisible();
  await expectAccessible(page, 'log time dialog');
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Time logged', { exact: true })).toBeVisible();

  // decimal hours
  await page.getByRole('button', { name: 'Log time' }).first().click();
  dialog = page.getByRole('dialog', { name: 'Log time' });
  await labelIn(dialog, 'Task').selectOption({ label: 'Design' });
  await labelIn(dialog, 'Staff').selectOption(employee.id);
  await labelIn(dialog, 'Time spent').fill('0.5');
  await expect(dialog.getByText('30 min (0:30)')).toBeVisible();
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog).toBeHidden();

  // non-billable task: the billable box is off and locked
  await page.getByRole('button', { name: 'Log time' }).first().click();
  dialog = page.getByRole('dialog', { name: 'Log time' });
  await labelIn(dialog, 'Task').selectOption({ label: 'Internal review (non-billable)' });
  await expect(dialog.getByRole('checkbox', { name: 'Billable' })).not.toBeChecked();
  await expect(dialog.getByRole('checkbox', { name: 'Billable' })).toBeDisabled();
  await labelIn(dialog, 'Staff').selectOption(employee.id);
  await labelIn(dialog, 'Time spent').fill('0:15');
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog).toBeHidden();

  const timesheet = page.getByRole('table', { name: `Time logged on ${name}` });
  await expect(timesheet.getByRole('row')).toHaveCount(4);
  await expect(page.getByText('Logged hours').locator('xpath=..')).toContainText('2:15');
  await expect(page.getByText('Unbilled hours', { exact: true }).first().locator('xpath=..')).toContainText('2:00');
  await expect(page.getByText(/About ₹3,000\.00 before tax/)).toBeVisible();
  await expect(page.getByRole('progressbar', { name: /Budget used/ })).toBeVisible();
  await expectAccessible(page, 'project detail');

  // ---- create invoice → a draft in Sales
  await page.getByRole('button', { name: 'Create invoice' }).click();
  const inv = page.getByRole('dialog', { name: `Create invoice for ${name}` });
  await expect(inv).toContainText('Unbilled billable time: 2:00');
  // Task hours: only layouts where each line has one rate are offered.
  const layout = inv.getByLabel('Show time on the invoice as');
  await expect(layout.locator('option')).toHaveText(['One line per task', 'One line per time entry']);
  await expect(layout).toHaveValue('task');
  await inv.getByRole('button', { name: 'Create draft invoice' }).click();
  await page.waitForURL(new RegExp(`/sales/invoices/${UUID}$`));
  await expect(page.getByText(/Draft invoice .+ created/)).toBeVisible();
  await expect(page.getByText(/review it, then approve it in Sales/i)).toBeVisible();
  await expect(page.getByRole('main')).toContainText('Design — 2.00 hrs');
  await expect(page.getByRole('main')).toContainText('₹3,000.00');
  await expect(page.getByRole('main')).toContainText(/Draft/);
  const invoiceNumber = ((await page.getByRole('heading', { level: 1 }).textContent()) ?? '').trim();
  expect(invoiceNumber).not.toBe('');
  // The invoice links back to the project it was made from.
  await expect(page.getByRole('link', { name })).toHaveAttribute('href', `/projects/${projectId}`);

  // ---- back on the project: the time is billed and locked, the invoice is listed
  await page.goto(`/projects/${projectId}`);
  await settle(page);
  await expect(timesheet.getByRole('link', { name: invoiceNumber })).toHaveCount(2);
  await expect(timesheet.getByText('Locked by invoice')).toHaveCount(2);
  await expect(timesheet.getByText('Non-billable')).toBeVisible();
  await page.getByRole('tab', { name: 'Invoices' }).click();
  await expect(page.getByRole('table', { name: 'Invoices of the project' }).getByRole('link', { name: invoiceNumber })).toBeVisible();
  // nothing left to bill
  await page.getByRole('button', { name: 'Create invoice' }).click();
  await page.getByRole('dialog', { name: `Create invoice for ${name}` }).getByRole('button', { name: 'Create draft invoice' }).click();
  await expect(page.getByRole('dialog', { name: `Create invoice for ${name}` }).getByText('No invoice was created')).toBeVisible();
  await page.getByRole('dialog', { name: `Create invoice for ${name}` }).getByRole('button', { name: 'Cancel' }).click();

  // ---- clone project (Zoho): same customer, billing, tasks and staff; no time
  await page.getByRole('button', { name: 'More project actions' }).click();
  await page.getByRole('menuitem', { name: 'Clone project' }).click();
  await page.waitForURL(new RegExp(`/projects/new\\?clone=${projectId}$`));
  await expect(field(page, 'Project name')).toHaveValue(`${name} (copy)`);
  await expect(field(page, 'Project code')).toHaveValue('');
  await expect(page.getByRole('radio', { name: /^Based on task hours/ })).toBeChecked();
  await expect(page.getByLabel('Task 1 name')).toHaveValue('Design');
  await expect(page.getByLabel('Task 1 rate per hour')).toHaveValue('1500');
  await expect(page.getByLabel('Task 2 name')).toHaveValue('Internal review');
  await expect(page.getByRole('table', { name: 'Staff of the project' })).toContainText(employee.displayName);
  await page.getByRole('button', { name: 'Save project' }).click();
  await page.waitForURL(new RegExp(`/projects/${UUID}$`));
  expect(page.url()).not.toContain(projectId);
  await expect(page.getByRole('heading', { level: 1, name: `${name} (copy)` })).toBeVisible();
  await expect(page.getByRole('main')).toContainText(`${customerName} · Based on task hours`);
  await expect(page.getByText('Logged hours').locator('xpath=..')).toContainText('0:00');

  // ---- the list shows the billing method in Zoho's words
  await page.goto('/projects');
  await page.getByRole('searchbox', { name: 'Search projects' }).fill(name);
  const rows = page.getByRole('table', { name: 'Projects list' }).getByRole('row');
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: `${name} (copy)` })).toContainText('Based on task hours');
  await expect(rows.filter({ hasText: `W-${stamp}` })).toContainText('2:15');

  // The only failed request is the refused second invoice (422, shown in the dialog).
  expect(errors.filter((e) => !/status of 422/.test(e))).toEqual([]);
});

test('budgets per task and per staff (Zoho): entered on the form, compared on the project page, changed in the dialogs, cleared when the budget type changes', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const { customerName, employee } = await seed(page, stamp);
  const name = `E2E Budgeted ${stamp}`;

  await page.goto('/projects/new');
  await settle(page);
  await field(page, 'Project name').fill(name);
  await pickFromCombobox(page, /^Customer/, customerName);
  await page.getByRole('radio', { name: /^Based on task hours/ }).check();
  // Zoho's budget choices
  await expect(field(page, 'Budget').locator('option')).toHaveText(['No budget', 'Total project cost', 'Total project hours', 'Hours per task', 'Hours per staff']);
  await field(page, 'Budget').selectOption('hours_per_task');
  await page.getByRole('button', { name: 'Add task' }).click();
  await page.getByLabel('Task 1 name').fill('Design');
  await page.getByLabel('Task 1 rate per hour').fill('1000');
  await page.getByRole('button', { name: 'Add task' }).click();
  await page.getByLabel('Task 2 name').fill('Build');
  await page.getByLabel('Task 2 rate per hour').fill('1000');
  await field(page, 'Add staff member').selectOption(employee.id);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  // No task has budget hours yet: refused before anything is sent.
  await page.getByRole('button', { name: 'Save project' }).click();
  await expect(page.getByText('Enter budget hours for at least one task, or choose another budget.')).toBeVisible();
  await page.getByLabel('Task 1 budget hours').fill('10');
  await page.getByLabel('Task 2 budget hours').fill('2:30');
  await expect(page.getByText(/Enter the budget hours of each task in Tasks below \(total 12:30\)/)).toBeVisible();
  await expectAccessible(page, 'project form with budget hours per task');
  await page.getByRole('button', { name: 'Save project' }).click();
  await page.waitForURL(new RegExp(`/projects/${UUID}$`));
  const projectId = page.url().split('/').pop() ?? '';

  // Time logged through the API: Design 3 h, Build 4 h (over its 2:30 budget).
  const res = await page.request.get(`/api/v1/projects/${projectId}`);
  const project = ((await res.json()) as { data: ProjectRef }).data;
  const task = (n: string) => project.tasks.find((t) => t.name === n)?.id ?? '';
  const today = iso(new Date());
  await apiPost(page.request, '/time-entries', { projectId, taskId: task('Design'), employeeId: employee.id, workDate: today, minutes: 180 });
  await apiPost(page.request, '/time-entries', { projectId, taskId: task('Build'), employeeId: employee.id, workDate: today, minutes: 240 });
  await page.reload();
  await settle(page);

  await expect(page.getByText('Budget: Hours per task')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Budget used: 56%' })).toBeVisible();
  const perTask = page.getByRole('table', { name: 'Budget hours per task' });
  await expect(perTask.getByRole('row').filter({ hasText: 'Build' }).getByRole('cell')).toHaveText(['BuildOver budget', '2:30', '4:00', '1:30 over', '160%']);
  await expect(perTask.getByRole('row').filter({ hasText: 'Design' }).getByRole('cell')).toHaveText(['Design', '10:00', '3:00', '7:00', '30%']);
  await expect(perTask.getByRole('row').filter({ hasText: 'Total' })).toContainText('12:30');
  await expect(perTask.getByRole('row').filter({ hasText: 'Total' })).toContainText('56%');
  await expectAccessible(page, 'project detail with budget hours per task');

  // A task's budget changes in its dialog.
  await page.getByRole('tab', { name: 'Tasks' }).click();
  await page.getByRole('button', { name: 'Edit task Build' }).click();
  const taskDialog = page.getByRole('dialog', { name: 'Edit task Build' });
  await expect(labelIn(taskDialog, 'Budget hours')).toHaveValue('2:30');
  await labelIn(taskDialog, 'Budget hours').fill('5');
  await taskDialog.getByRole('button', { name: 'Save task' }).click();
  await expect(taskDialog).toBeHidden();
  await expect(perTask.getByRole('row').filter({ hasText: 'Build' }).getByRole('cell')).toHaveText(['Build', '5:00', '4:00', '1:00', '80%']);

  // Hours per staff: the task budgets are cleared, the staff member gets one.
  await page.getByRole('main').getByRole('link', { name: 'Edit', exact: true }).click();
  await page.waitForURL(`**/projects/${projectId}/edit`);
  await settle(page);
  await expect(page.getByLabel('Task 1 budget hours')).toHaveValue('10:00');
  await field(page, 'Budget').selectOption('hours_per_staff');
  await expect(page.getByLabel('Task 1 budget hours')).toHaveCount(0);
  await page.getByLabel(`Budget hours of ${employee.displayName}`).fill('6');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForURL(`**/projects/${projectId}`);
  await settle(page);
  await expect(page.getByText('Budget: Hours per staff')).toBeVisible();
  const perStaff = page.getByRole('table', { name: 'Budget hours per staff member' });
  await expect(perStaff.getByRole('row').filter({ hasText: employee.displayName }).getByRole('cell')).toHaveText([`${employee.displayName}Over budget`, '6:00', '7:00', '1:00 over', '116.67%']);
  const after = ((await (await page.request.get(`/api/v1/projects/${projectId}`)).json()) as { data: { tasks: { budgetMinutes: number | null }[] } }).data;
  expect(after.tasks.map((t) => t.budgetMinutes)).toEqual([null, null]);

  // The staff member's budget changes in the rate dialog.
  await page.getByRole('tab', { name: 'Staff' }).click();
  await page.getByRole('button', { name: `Change the rate or budget hours of ${employee.displayName}` }).click();
  const staffDialog = page.getByRole('dialog', { name: `Rate and budget of ${employee.displayName}` });
  await labelIn(staffDialog, 'Budget hours').fill('8');
  await staffDialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(staffDialog).toBeHidden();
  await expect(perStaff.getByRole('row').filter({ hasText: employee.displayName }).getByRole('cell')).toHaveText([employee.displayName, '8:00', '7:00', '1:00', '87.5%']);
  await expectAccessible(page, 'project detail with budget hours per staff');
  expect(errors).toEqual([]);
});

test('a fixed-cost project is invoiced in part, and a project with time cannot be deleted', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const { customerId, employee } = await seed(page, stamp);
  const name = `E2E Fixed ${stamp}`;
  const project = await apiPost<ProjectRef>(page.request, '/projects', {
    projectName: name,
    customerId,
    billingMethod: 'fixed_cost',
    fixedCostAmount: '10000',
    tasks: [{ name: 'Delivery' }],
    staff: [{ employeeId: employee.id }],
  });
  await apiPost(page.request, '/time-entries', { projectId: project.id, taskId: project.tasks[0]?.id, employeeId: employee.id, workDate: iso(new Date()), minutes: 45 });

  await page.goto('/projects');
  await page.getByRole('searchbox', { name: 'Search projects' }).fill(name);
  // The search is applied (debounced) to the URL before a row is opened.
  await expect(page).toHaveURL(/search=E2E/);
  await expect(page.getByRole('table', { name: 'Projects list' }).getByRole('row').filter({ hasText: name })).toContainText('Fixed cost for project');
  await page.getByRole('link', { name }).click();
  await page.waitForURL(`**/projects/${project.id}`);
  await settle(page);
  await expect(page.getByText('Project cost').locator('xpath=..')).toContainText('₹10,000.00');

  await page.getByRole('button', { name: 'Create invoice' }).click();
  const inv = page.getByRole('dialog', { name: `Create invoice for ${name}` });
  await expect(labelIn(inv, 'Amount to invoice')).toHaveValue('10000.00');
  await labelIn(inv, 'Amount to invoice').fill('12000');
  await inv.getByRole('button', { name: 'Create draft invoice' }).click();
  await expect(inv.getByText(/^Only ₹10,000\.00 of the project cost is left to invoice\.$/)).toBeVisible();
  await labelIn(inv, 'Amount to invoice').fill('4000');
  await inv.getByRole('button', { name: 'Create draft invoice' }).click();
  await page.waitForURL(new RegExp(`/sales/invoices/${UUID}$`));
  await expect(page.getByRole('main')).toContainText('₹4,000.00');

  await page.goto(`/projects/${project.id}`);
  await settle(page);
  await expect(page.getByText('Project cost').locator('xpath=..')).toContainText('Left to invoice ₹6,000.00');

  // delete is refused (time logged): the project can be marked inactive instead
  await page.getByRole('button', { name: 'More project actions' }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('alertdialog', { name: `Delete ${name}?` }).getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(/cannot be deleted; mark it inactive instead/)).toBeVisible();
  await page.getByRole('button', { name: 'More project actions' }).click();
  await page.getByRole('menuitem', { name: 'Mark as inactive' }).click();
  await page.getByRole('alertdialog', { name: `Mark ${name} as inactive?` }).getByRole('button', { name: 'Mark as inactive' }).click();
  await expect(page.getByRole('main').getByText('This project is inactive')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Log time' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More project actions' }).click();
  await page.getByRole('menuitem', { name: 'Mark as active' }).click();
  await expect(page.getByRole('button', { name: 'Log time' })).toBeVisible();

  expect(errors.filter((e) => !/status of 4(09|22)/.test(e))).toEqual([]);
});

test('the timer survives a reload, stops into Log time rounded up, caps at 24 hours; the weekly timesheet totals staff × days', async ({ page }) => {
  test.setTimeout(240_000);
  const errors = trackErrors(page);
  const stamp = newStamp();
  const { customerId, employee } = await seed(page, stamp);
  const name = `E2E Hourly ${stamp}`;
  const project = await apiPost<ProjectRef>(page.request, '/projects', {
    projectName: name,
    customerId,
    billingMethod: 'project_hours',
    hourlyRate: '1000',
    tasks: [{ name: 'Build' }],
    staff: [{ employeeId: employee.id }],
  });
  const taskId = project.tasks[0]?.id ?? '';
  const today = new Date();
  const monday = mondayOf(today);
  const lastWeek = new Date(monday);
  lastWeek.setDate(monday.getDate() - 5);
  const entry = (d: Date, minutes: number) => apiPost(page.request, '/time-entries', { projectId: project.id, taskId, employeeId: employee.id, workDate: iso(d), minutes, notes: 'E2E weekly' });
  await entry(monday, 60);
  await entry(today, 120);
  await entry(lastWeek, 45);

  // ---- timer: start, survives a reload, only the start time is stored
  await page.goto('/projects/timesheets');
  await expect(page.getByRole('heading', { level: 1, name: 'Timesheets' })).toBeVisible();
  await settle(page);
  await page.getByRole('button', { name: 'Start timer' }).click();
  await expect(page.getByRole('timer')).toHaveText(/^00:00:0\d$/);
  const stored = await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cb.timer.')).map((k) => ({ key: k, value: localStorage.getItem(k) ?? '' })));
  expect(stored).toHaveLength(1);
  const timerKey = stored[0]?.key ?? '';
  expect(stored[0]?.value).toMatch(/^\d{13}$/);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Stop timer' })).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText(/^00:00:\d\d$/);

  // stop → Log time with the elapsed time rounded up to a whole minute and today's date
  await page.getByRole('button', { name: 'Stop timer' }).click();
  const dialog = page.getByRole('dialog', { name: 'Log time' });
  await expect(labelIn(dialog, 'Time spent')).toHaveValue('0:01');
  await expect(labelIn(dialog, 'Date')).toHaveValue(iso(today));
  await labelIn(dialog, 'Project').selectOption(project.id);
  await labelIn(dialog, 'Task').selectOption(taskId);
  await labelIn(dialog, 'Staff').selectOption(employee.id);
  await dialog.getByRole('button', { name: 'Save time' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Start timer' })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), timerKey)).toBeNull();

  // a timer left running for more than a day stops at 24 hours
  await page.evaluate((k) => { localStorage.setItem(k, String(Date.now() - 25 * 3_600_000)); }, timerKey);
  await page.reload();
  await expect(page.getByText('The timer stopped at 24 hours')).toBeVisible();
  await expect(page.getByRole('timer')).toHaveText('24:00:00');
  await page.getByRole('button', { name: 'Stop timer' }).click();
  await expect(labelIn(page.getByRole('dialog', { name: 'Log time' }), 'Time spent')).toHaveValue('24:00');
  await page.getByRole('dialog', { name: 'Log time' }).getByRole('button', { name: 'Cancel' }).click();
  // cancelling keeps the timer; discarding removes it
  await expect(page.getByRole('button', { name: 'Stop timer' })).toBeVisible();
  await page.getByRole('button', { name: 'Discard' }).click();
  await page.getByRole('alertdialog', { name: 'Discard the timer?' }).getByRole('button', { name: 'Discard timer' }).click();
  await expect(page.getByRole('button', { name: 'Start timer' })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), timerKey)).toBeNull();

  // ---- list with filters and totals
  await field(page, 'Project').selectOption(project.id);
  await expect(page.getByRole('table', { name: 'Time entries' }).getByRole('row')).toHaveCount(5);
  await expect(page.getByLabel('Time totals of the filtered entries')).toContainText(hm(60 + 120 + 45 + 1));
  await expectAccessible(page, 'timesheets list');

  // ---- weekly view: staff × days with daily and weekly totals
  await page.getByRole('tab', { name: 'Weekly' }).click();
  const grid = page.getByRole('table', { name: /^Hours logged in the week of/ });
  await expect(grid).toBeVisible();
  const row = grid.getByRole('row').filter({ hasText: employee.displayName });
  const sameDay = iso(monday) === iso(today);
  const thisWeek = 60 + 120 + 1;
  await expect(row).toContainText(hm(thisWeek));
  await expect(row).toContainText(sameDay ? hm(thisWeek) : '1:00');
  if (!sameDay) await expect(row).toContainText('2:01');
  await expect(grid.getByTestId('week-total')).toHaveText(hm(thisWeek));
  await expectAccessible(page, 'weekly timesheet');

  await page.getByRole('button', { name: 'Previous week' }).click();
  await expect(grid.getByTestId('week-total')).toHaveText('0:45');
  await page.getByRole('button', { name: 'This week' }).click();
  await expect(grid.getByTestId('week-total')).toHaveText(hm(thisWeek));

  // a cell opens the list filtered to that staff member and day
  await row.getByRole('link', { name: new RegExp(`^${hm(sameDay ? thisWeek : 60)} by ${esc(employee.displayName)} on `) }).click();
  await expect(page).toHaveURL(new RegExp(`view=list.*from=${iso(monday)}.*to=${iso(monday)}`));
  // Header + Monday's entries: on a Monday that is the 1:00, the 2:00 and the timer's 0:01; otherwise only the 1:00.
  await expect(page.getByRole('table', { name: 'Time entries' }).getByRole('row')).toHaveCount(sameDay ? 4 : 2);

  expect(errors).toEqual([]);
});
