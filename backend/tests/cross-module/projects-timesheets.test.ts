/**
 * Projects and timesheets across modules: projects for customers (Module 1),
 * staff who are employees (Module 11), time logged under the project rules,
 * and invoicing into ONE draft sales invoice (Module 3) per call — for each
 * billing method. Billed time is derived from the invoice: voiding or deleting
 * it frees the time; concurrent calls never bill an entry twice; nothing is
 * posted until the invoice is approved. Permissions and organisation
 * isolation hold. Uses the dedicated test organisations 9001/9002.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIst } from '../../src/common/utils/db-values.js';
import type { TenantClient } from '../../src/database/prisma-client.js';
import { Books, testGstin } from '../helpers/books.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let admin: Books;
let staff: Books;
let viewer: Books;
let beta: Books;
let alphaDb: TenantClient;
let gst18: string;
let customer: string;
let asha: string;
let ravi: string;
let meera: string;
let leftCompany: string;
let betaEmployee: string;

const today = todayIst();
const day = (n: number) => addDays(today, -n);

interface Task {
  id: string;
  name: string;
  ratePerHour: string | null;
  billable: boolean;
  status: string;
  budgetMinutes: number | null;
  loggedMinutes: number;
}
interface StaffMember {
  id: string;
  employeeId: string;
  employeeNumber: string | null;
  name: string;
  employeeActive: boolean;
  ratePerHour: string | null;
  budgetMinutes: number | null;
  loggedMinutes: number;
}
interface Project {
  id: string;
  projectName: string;
  projectCode: string | null;
  billingMethod: string;
  status: string;
  version: number;
  customer: { id: string; displayName: string };
  fixedCostAmount: string | null;
  hourlyRate: string | null;
  budgetType: string;
  budgetMinutes: number | null;
  loggedMinutes: number;
  unbilledMinutes: number;
  tasks: Task[];
  staff: StaffMember[];
}
interface TimeEntry {
  id: string;
  minutes: number;
  billable: boolean;
  billed: boolean;
  version: number;
  workDate: string;
  invoice: { id: string; invoiceNumber: string; status: string } | null;
  billedRate: string | null;
  employee: { id: string; name: string };
  task: { id: string; name: string };
}
interface Summary {
  loggedMinutes: number;
  billableMinutes: number;
  billedMinutes: number;
  unbilledMinutes: number;
  unbilledValue: string;
  unbilledValueComplete: boolean;
  invoicedAmount: string;
  remainingFixedAmount: string | null;
  budget: { type: string; usedMinutes: number | null; percent: string } | null;
  invoices: { invoiceId: string; invoiceNumber: string; status: string; amount: string; kind: string }[];
  tasks: { taskId: string; name: string; loggedMinutes: number; unbilledMinutes: number }[];
  staff: { employeeId: string; name: string; loggedMinutes: number; billedMinutes: number }[];
}
interface InvoiceResult {
  invoice: { id: string; invoiceNumber: string; status: string; taxableTotal: string; total: string };
  kind: string;
  amount: string;
  entriesBilled: number;
  minutesBilled: number;
}
interface Invoice {
  id: string;
  invoiceNumber: string;
  status: string;
  version: number;
  taxableTotal: string;
  customer: { id: string };
  orderNumber: string | null;
  lines: { description: string; quantity: string; unit: string | null; rate: string; hsnSac: string | null; taxRateId: string | null; taxableAmount: string }[];
}

let seq = 0;
const unique = (base: string) => `${base} ${String(++seq)}`;

async function newEmployee(db: TenantClient, orgId: number, firstName: string, lastName: string | null, status: 'active' | 'inactive' = 'active'): Promise<string> {
  const e = await db.employee.create({ data: { organisationId: orgId, employeeNumber: `EMP-${String(++seq).padStart(4, '0')}`, firstName, lastName, status } });
  return e.id;
}

async function orgIdOf(platformOrgId: string): Promise<number> {
  const { rows } = await rt.sql.query<{ id: string }>('SELECT id FROM organisations WHERE platform_org_id = $1', [platformOrgId]);
  return Number(rows[0]?.id);
}

async function createProject(body: Record<string, unknown>, as: Books = admin): Promise<Project> {
  return as.ok<Project>(as.post('/projects', { customerId: customer, ...body, projectName: body['projectName'] ?? unique('Project') }), 201);
}

const log = (projectId: string, taskId: string, employeeId: string, minutes: number, workDate = day(3), extra: Record<string, unknown> = {}, as: Books = admin) =>
  as.ok<TimeEntry>(as.post('/time-entries', { projectId, taskId, employeeId, workDate, minutes, ...extra }), 201);
const entries = (q: string) => admin.ok<TimeEntry[]>(admin.get(`/time-entries?pageSize=200&${q}`));
const summary = (id: string) => admin.ok<Summary>(admin.get(`/projects/${id}/summary`));
const invoiceOf = (id: string) => admin.ok<Invoice>(admin.get(`/invoices/${id}`));
const taskId = (p: Project, name: string) => {
  const t = p.tasks.find((x) => x.name === name);
  if (!t) throw new Error(`task ${name} missing`);
  return t.id;
};

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  admin = await Books.signIn(rt, 'admin', '9001');
  staff = await Books.signIn(rt, 'staff', '9001');
  viewer = await Books.signIn(rt, 'viewer', '9001');
  beta = await Books.signIn(rt, 'beta-admin', '9002');
  await admin.registerForGst('27');
  gst18 = await admin.taxRateId('GST 18%');
  customer = (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: 'Thane Design Studio', gstTreatment: 'registered_business', gstin: testGstin('27', 'AAACT1234Q') }), 201)).id;
  await beta.ok(beta.get('/projects'));
  const alphaId = await orgIdOf('9001');
  alphaDb = await rt.tenants.get(alphaId);
  // Employees are owned by the employees module; the tests only need rows.
  asha = await newEmployee(alphaDb, alphaId, 'Asha', 'Rao');
  ravi = await newEmployee(alphaDb, alphaId, 'Ravi', 'Kumar');
  meera = await newEmployee(alphaDb, alphaId, 'Meera', null);
  leftCompany = await newEmployee(alphaDb, alphaId, 'Old', 'Timer', 'inactive');
  const betaId = await orgIdOf('9002');
  betaEmployee = await newEmployee(await rt.tenants.get(betaId), betaId, 'Beta', 'Person');
});

afterAll(async () => {
  await rt.close();
});

describe('projects', () => {
  it('validates billing method, budget, SAC and staff when creating', async () => {
    await admin.fails(admin.post('/projects', { projectName: 'X1', customerId: customer, billingMethod: 'fixed_cost' }), 422, 'fixed_cost_required');
    await admin.fails(admin.post('/projects', { projectName: 'X2', customerId: customer, billingMethod: 'project_hours' }), 422, 'hourly_rate_required');
    await admin.fails(admin.post('/projects', { projectName: 'X3', customerId: customer, billingMethod: 'task_hours', hourlyRate: '100' }), 422, 'hourly_rate_not_applicable');
    await admin.fails(admin.post('/projects', { projectName: 'X4', customerId: customer, billingMethod: 'task_hours', budgetType: 'hours' }), 422, 'budget_hours_required');
    await admin.fails(admin.post('/projects', { projectName: 'X5', customerId: customer, billingMethod: 'task_hours', budgetMinutes: 600 }), 422, 'budget_inconsistent');
    await admin.fails(admin.post('/projects', { projectName: 'X6', customerId: customer, billingMethod: 'task_hours', sacCode: '123' }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/projects', { projectName: 'X7', customerId: customer, billingMethod: 'task_hours', staff: [{ employeeId: leftCompany }] }), 422, 'employee_inactive');
    await admin.fails(admin.post('/projects', { projectName: 'X8', customerId: customer, billingMethod: 'task_hours', staff: [{ employeeId: betaEmployee }] }), 422, 'employee_unknown');
    await admin.fails(admin.post('/projects', { projectName: 'X9', customerId: customer, billingMethod: 'task_hours', tasks: [{ name: 'Design' }, { name: ' design ' }] }), 422, 'duplicate_in_list');
    const salesAccount = await admin.accountId('sales');
    const receivable = await admin.accountId('accounts_receivable');
    await admin.fails(admin.post('/projects', { projectName: 'X10', customerId: customer, billingMethod: 'task_hours', incomeAccountId: receivable }), 422, 'account_not_allowed');
    const p = await createProject({ projectName: 'X11', billingMethod: 'task_hours', incomeAccountId: salesAccount });
    expect(p.status).toBe('active');
  });

  it('creates a project with tasks and staff, unique by name, and lists it', async () => {
    const p = await createProject({
      projectName: 'Website Revamp',
      projectCode: 'WEB-1',
      billingMethod: 'project_hours',
      hourlyRate: '1500',
      budgetType: 'hours',
      budgetMinutes: 6000,
      taxRateId: gst18,
      sacCode: '998314',
      tasks: [{ name: 'Design' }, { name: 'Build' }, { name: 'Meetings', billable: false }],
      staff: [{ employeeId: asha }, { employeeId: ravi }],
    });
    expect(p).toMatchObject({ projectCode: 'WEB-1', billingMethod: 'project_hours', hourlyRate: '1500', budgetType: 'hours', budgetMinutes: 6000, loggedMinutes: 0, customer: { id: customer, displayName: 'Thane Design Studio' } });
    expect(p.tasks.map((t) => [t.name, t.billable])).toEqual([
      ['Design', true],
      ['Build', true],
      ['Meetings', false],
    ]);
    expect(p.staff.map((s) => [s.name, s.employeeActive])).toEqual([
      ['Asha Rao', true],
      ['Ravi Kumar', true],
    ]);
    await admin.fails(admin.post('/projects', { projectName: 'website  revamp', customerId: customer, billingMethod: 'task_hours' }), 409, 'DUPLICATE_RECORD');
    await admin.fails(admin.post('/projects', { projectName: 'Other', projectCode: 'WEB-1', customerId: customer, billingMethod: 'task_hours' }), 409, 'DUPLICATE_RECORD');
    const list = await admin.ok<{ id: string; projectName: string; loggedMinutes: number }[]>(admin.get('/projects?search=web-1'));
    expect(list.map((x) => x.id)).toEqual([p.id]);
    const options = await staff.ok<{ id: string; employeeNumber: string; name: string }[]>(staff.get('/projects/staff-options'));
    expect(options.map((o) => o.name)).toEqual(['Asha Rao', 'Meera', 'Ravi Kumar']);
    expect(Object.keys(options[0] ?? {}).sort()).toEqual(['employeeNumber', 'id', 'name']);
  });

  it('edits tasks and staff, and keeps a stale form from overwriting them', async () => {
    const p = await createProject({ billingMethod: 'task_hours', tasks: [{ name: 'Plan', ratePerHour: '1000' }] });
    const withTask = await admin.ok<Project>(admin.post(`/projects/${p.id}/tasks`, { name: 'Review', ratePerHour: '1200' }), 201);
    expect(withTask.version).toBeGreaterThan(p.version);
    await admin.fails(admin.put(`/projects/${p.id}`, { version: p.version, description: 'stale' }), 409, 'CONCURRENT_UPDATE');
    const synced = await admin.ok<Project>(
      admin.put(`/projects/${p.id}`, {
        version: withTask.version,
        tasks: [{ id: taskId(withTask, 'Plan'), name: 'Planning', ratePerHour: '1100' }, { name: 'Testing' }],
        staff: [{ employeeId: meera, ratePerHour: '900' }],
      }),
    );
    expect(synced.tasks.map((t) => [t.name, t.ratePerHour])).toEqual([
      ['Planning', '1100'],
      ['Testing', null],
    ]);
    expect(synced.staff.map((s) => [s.name, s.ratePerHour])).toEqual([['Meera', '900']]);
    const staffRow = synced.staff[0];
    const updated = await admin.ok<Project>(admin.put(`/projects/${p.id}/staff/${staffRow?.id ?? ''}`, { ratePerHour: '950' }));
    expect(updated.staff[0]?.ratePerHour).toBe('950');
    await admin.fails(admin.post(`/projects/${p.id}/staff`, { employeeId: meera }), 409);
    await admin.fails(admin.post(`/projects/${p.id}/staff`, { employeeId: leftCompany }), 422, 'employee_inactive');
    const inactive = await admin.ok<Project>(admin.put(`/projects/${p.id}/tasks/${taskId(synced, 'Testing')}`, { status: 'inactive', billable: false }));
    expect(inactive.tasks.find((t) => t.name === 'Testing')).toMatchObject({ status: 'inactive', billable: false });
  });
});

describe('budgets (Zoho: total cost, total hours, hours per task, hours per staff)', () => {
  interface Line { id: string; name: string; budgetMinutes: number | null; usedMinutes: number; remainingMinutes: number | null; percent: string | null; overBudget: boolean }
  interface Budget { type: string; budgetMinutes: number | null; budgetAmount: string | null; usedMinutes: number | null; usedAmount: string | null; remainingMinutes: number | null; remainingAmount: string | null; percent: string; overBudget: boolean; lines: Line[] }
  const budgetOf = async (id: string) => (await admin.ok<{ budget: Budget | null }>(admin.get(`/projects/${id}/summary`))).budget;
  const project = (id: string) => admin.ok<Project>(admin.get(`/projects/${id}`));

  it('hours per task: needs budget hours on at least one task, and compares each task with its budget', async () => {
    const base = { customerId: customer, billingMethod: 'task_hours', budgetType: 'hours_per_task' };
    await admin.fails(admin.post('/projects', { ...base, projectName: 'PT1', tasks: [{ name: 'Design', ratePerHour: '1000' }] }), 422, 'budget_task_hours_required');
    await admin.fails(admin.post('/projects', { ...base, projectName: 'PT2', budgetMinutes: 600, tasks: [{ name: 'Design', budgetMinutes: 60 }] }), 422, 'budget_inconsistent');
    await admin.fails(admin.post('/projects', { ...base, projectName: 'PT3', tasks: [{ name: 'Design', budgetMinutes: 0 }] }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/projects', { ...base, projectName: 'PT4', tasks: [{ name: 'Design', budgetMinutes: 60 }], staff: [{ employeeId: asha, budgetMinutes: 60 }] }), 422, 'budget_inconsistent');
    await admin.fails(admin.post('/projects', { ...base, budgetType: 'hours', budgetMinutes: 600, projectName: 'PT5', tasks: [{ name: 'Design', budgetMinutes: 60 }] }), 422, 'budget_inconsistent');

    const p = await createProject({
      ...base,
      tasks: [{ name: 'Design', ratePerHour: '1000', budgetMinutes: 600 }, { name: 'Build', ratePerHour: '1000', budgetMinutes: 300 }, { name: 'Support', ratePerHour: '800' }],
      staff: [{ employeeId: asha }, { employeeId: ravi }],
    });
    expect(p).toMatchObject({ budgetType: 'hours_per_task', budgetMinutes: null });
    expect(p.tasks.map((t) => [t.name, t.budgetMinutes])).toEqual([['Design', 600], ['Build', 300], ['Support', null]]);
    await log(p.id, taskId(p, 'Design'), asha, 420, day(25));
    await log(p.id, taskId(p, 'Build'), ravi, 360, day(25));
    await log(p.id, taskId(p, 'Support'), asha, 60, day(26));

    const b = await budgetOf(p.id);
    expect(b).toMatchObject({ type: 'hours_per_task', budgetMinutes: 900, usedMinutes: 840, remainingMinutes: 60, percent: '93.33', overBudget: false, budgetAmount: null });
    expect(b?.lines).toEqual([
      { id: taskId(p, 'Build'), name: 'Build', budgetMinutes: 300, usedMinutes: 360, remainingMinutes: -60, percent: '120.00', overBudget: true },
      { id: taskId(p, 'Design'), name: 'Design', budgetMinutes: 600, usedMinutes: 420, remainingMinutes: 180, percent: '70.00', overBudget: false },
      { id: taskId(p, 'Support'), name: 'Support', budgetMinutes: null, usedMinutes: 60, remainingMinutes: null, percent: null, overBudget: false },
    ]);

    // Task budgets change through the task endpoints; the last budget cannot be removed.
    await admin.ok(admin.put(`/projects/${p.id}/tasks/${taskId(p, 'Build')}`, { budgetMinutes: 480 }));
    expect((await budgetOf(p.id))?.lines[0]).toMatchObject({ name: 'Build', budgetMinutes: 480, percent: '75.00', overBudget: false });
    await admin.ok(admin.put(`/projects/${p.id}/tasks/${taskId(p, 'Design')}`, { budgetMinutes: null }));
    await admin.fails(admin.put(`/projects/${p.id}/tasks/${taskId(p, 'Build')}`, { budgetMinutes: null }), 422, 'budget_task_hours_required');
    const qa = await admin.ok<Project>(admin.post(`/projects/${p.id}/tasks`, { name: 'QA', budgetMinutes: 120 }), 201);
    expect(qa.tasks.find((t) => t.name === 'QA')?.budgetMinutes).toBe(120);
    await admin.fails(admin.post(`/projects/${p.id}/staff`, { employeeId: meera, budgetMinutes: 60 }), 422, 'budget_inconsistent');
    const after = await project(p.id);
    expect(after.tasks.map((t) => [t.name, t.budgetMinutes])).toEqual([['Design', null], ['Build', 480], ['Support', null], ['QA', 120]]);
    expect((await budgetOf(p.id))).toMatchObject({ budgetMinutes: 600, usedMinutes: 840, remainingMinutes: -240, percent: '140.00', overBudget: true });
  });

  it('hours per staff: compares each staff member with their budget; switching the budget type clears budgets that no longer apply', async () => {
    let p = await createProject({ billingMethod: 'task_hours', budgetType: 'hours_per_task', tasks: [{ name: 'Audit', ratePerHour: '900', budgetMinutes: 600 }], staff: [{ employeeId: asha }, { employeeId: ravi }] });
    await log(p.id, taskId(p, 'Audit'), asha, 480, day(27));
    await log(p.id, taskId(p, 'Audit'), ravi, 360, day(27));

    // Without staff budgets the switch is refused and nothing changes.
    await admin.fails(admin.put(`/projects/${p.id}`, { version: p.version, budgetType: 'hours_per_staff' }), 422, 'budget_staff_hours_required');
    expect((await project(p.id)).tasks[0]?.budgetMinutes).toBe(600);

    p = await admin.ok<Project>(admin.put(`/projects/${p.id}`, { version: p.version, budgetType: 'hours_per_staff', staff: [{ employeeId: asha, budgetMinutes: 600 }, { employeeId: ravi, budgetMinutes: 300 }] }));
    expect(p.budgetType).toBe('hours_per_staff');
    expect(p.tasks.map((t) => t.budgetMinutes)).toEqual([null]);
    expect(p.staff.map((s) => [s.name, s.budgetMinutes])).toEqual([['Asha Rao', 600], ['Ravi Kumar', 300]]);
    const audit = await alphaDb.auditLog.findFirst({ where: { entityType: 'project', entityId: p.id, action: 'project.updated' }, orderBy: { occurredAt: 'desc' } });
    expect(audit?.metadata).toMatchObject({ taskBudgetsCleared: 1 });

    const b = await budgetOf(p.id);
    expect(b).toMatchObject({ type: 'hours_per_staff', budgetMinutes: 900, usedMinutes: 840, remainingMinutes: 60, percent: '93.33', overBudget: false });
    expect(b?.lines).toEqual([
      { id: asha, name: 'Asha Rao', budgetMinutes: 600, usedMinutes: 480, remainingMinutes: 120, percent: '80.00', overBudget: false },
      { id: ravi, name: 'Ravi Kumar', budgetMinutes: 300, usedMinutes: 360, remainingMinutes: -60, percent: '120.00', overBudget: true },
    ]);

    // The staff endpoint changes the rate and / or the budget.
    const raviRow = p.staff.find((s) => s.employeeId === ravi);
    await admin.fails(admin.put(`/projects/${p.id}/staff/${raviRow?.id ?? ''}`, {}), 400, 'VALIDATION_FAILED');
    const changed = await admin.ok<Project>(admin.put(`/projects/${p.id}/staff/${raviRow?.id ?? ''}`, { budgetMinutes: 360 }));
    expect(changed.staff.find((s) => s.employeeId === ravi)).toMatchObject({ budgetMinutes: 360, ratePerHour: null });
    expect((await budgetOf(p.id))?.lines[1]).toMatchObject({ percent: '100.00', overBudget: false, remainingMinutes: 0 });
    await admin.fails(admin.post(`/projects/${p.id}/tasks`, { name: 'Extra', budgetMinutes: 60 }), 422, 'budget_inconsistent');

    // Total project hours: staff budgets are cleared; the summary compares all logged time.
    const hours = await admin.ok<Project>(admin.put(`/projects/${p.id}`, { version: changed.version, budgetType: 'hours', budgetMinutes: 1200 }));
    expect(hours.staff.map((s) => s.budgetMinutes)).toEqual([null, null]);
    expect(await budgetOf(p.id)).toMatchObject({ type: 'hours', budgetMinutes: 1200, usedMinutes: 840, remainingMinutes: 360, percent: '70.00', overBudget: false, lines: [] });
  });

  it('total project cost compares invoiced (before tax) plus unbilled time at current rates with the budgeted amount', async () => {
    const p = await createProject({ billingMethod: 'project_hours', hourlyRate: '1000', budgetType: 'amount', budgetAmount: '5000', tasks: [{ name: 'Advice' }], staff: [{ employeeId: meera }] });
    await log(p.id, taskId(p, 'Advice'), meera, 360, day(28));
    expect(await budgetOf(p.id)).toMatchObject({ type: 'amount', budgetAmount: '5000.00', usedAmount: '6000.00', remainingAmount: '-1000.00', percent: '120.00', overBudget: true, budgetMinutes: null, usedMinutes: null, lines: [] });
  });
});

describe('time entries', () => {
  let p: Project;
  let other: Project;

  beforeAll(async () => {
    p = await createProject({ billingMethod: 'project_hours', hourlyRate: '1000', tasks: [{ name: 'Work' }, { name: 'Internal', billable: false }], staff: [{ employeeId: asha }, { employeeId: ravi }] });
    other = await createProject({ billingMethod: 'project_hours', hourlyRate: '1000', tasks: [{ name: 'Other work' }], staff: [{ employeeId: asha }] });
  });

  it('logs time for staff of an active project; non-billable tasks force non-billable time', async () => {
    const e = await log(p.id, taskId(p, 'Work'), asha, 90);
    expect(e).toMatchObject({ minutes: 90, billable: true, billed: false, invoice: null, employee: { id: asha, name: 'Asha Rao' }, task: { name: 'Work' } });
    const internal = await log(p.id, taskId(p, 'Internal'), asha, 30, day(3), { billable: true });
    expect(internal.billable).toBe(false);
    const notBillable = await log(p.id, taskId(p, 'Work'), ravi, 15, day(3), { billable: false });
    expect(notBillable.billable).toBe(false);
  });

  it('refuses non-staff, inactive or unknown employees, other projects’ tasks, future days and bad durations', async () => {
    const work = taskId(p, 'Work');
    await admin.fails(admin.post('/time-entries', { projectId: p.id, taskId: work, employeeId: meera, workDate: day(1), minutes: 60 }), 422, 'not_project_staff');
    await admin.fails(admin.post('/time-entries', { projectId: p.id, taskId: work, employeeId: leftCompany, workDate: day(1), minutes: 60 }), 422, 'employee_inactive');
    await admin.fails(admin.post('/time-entries', { projectId: p.id, taskId: work, employeeId: betaEmployee, workDate: day(1), minutes: 60 }), 422, 'employee_unknown');
    await admin.fails(admin.post('/time-entries', { projectId: p.id, taskId: taskId(other, 'Other work'), employeeId: asha, workDate: day(1), minutes: 60 }), 422, 'task_unknown');
    await admin.fails(admin.post('/time-entries', { projectId: p.id, taskId: work, employeeId: asha, workDate: addDays(today, 1), minutes: 60 }), 422, 'future_date');
    await admin.fails(admin.post('/time-entries', { projectId: p.id, taskId: work, employeeId: asha, workDate: day(1), minutes: 0 }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/time-entries', { projectId: p.id, taskId: work, employeeId: asha, workDate: day(1), minutes: 1441 }), 400, 'VALIDATION_FAILED');
    await admin.fails(admin.post('/time-entries', { projectId: p.id, taskId: work, employeeId: asha, workDate: day(1), minutes: '60' }), 400, 'VALIDATION_FAILED');
    // Today is allowed.
    await log(p.id, work, ravi, 5, today);
  });

  it('caps one employee at 24 hours per day across projects, including on edit', async () => {
    const d = day(6);
    await log(p.id, taskId(p, 'Work'), asha, 600, d);
    const second = await log(other.id, taskId(other, 'Other work'), asha, 800, d);
    await admin.fails(admin.post('/time-entries', { projectId: p.id, taskId: taskId(p, 'Work'), employeeId: asha, workDate: d, minutes: 41 }), 422, 'daily_limit_exceeded');
    await log(p.id, taskId(p, 'Work'), asha, 40, d); // exactly 24:00
    await admin.fails(admin.put(`/time-entries/${second.id}`, { version: second.version, minutes: 801 }), 422, 'daily_limit_exceeded');
    const shorter = await admin.ok<TimeEntry>(admin.put(`/time-entries/${second.id}`, { version: second.version, minutes: 700 }));
    expect(shorter.minutes).toBe(700);
    await admin.fails(admin.put(`/time-entries/${second.id}`, { version: second.version, minutes: 600 }), 409, 'CONCURRENT_UPDATE');
  });

  it('refuses time on an inactive project or task', async () => {
    const fresh = await admin.ok<Project>(admin.get(`/projects/${other.id}`));
    const off = await admin.ok<Project>(admin.post(`/projects/${other.id}/deactivate`, { version: fresh.version }));
    expect(off.status).toBe('inactive');
    await admin.fails(admin.post('/time-entries', { projectId: other.id, taskId: taskId(other, 'Other work'), employeeId: asha, workDate: day(2), minutes: 30 }), 422, 'project_inactive');
    await admin.fails(admin.post(`/projects/${other.id}/deactivate`, { version: off.version }), 409, 'INVALID_STATE_TRANSITION');
    const on = await admin.ok<Project>(admin.post(`/projects/${other.id}/activate`, { version: off.version }));
    expect(on.status).toBe('active');
    const t = await admin.ok<Project>(admin.post(`/projects/${other.id}/tasks`, { name: 'Closed task' }), 201);
    await admin.ok(admin.put(`/projects/${other.id}/tasks/${taskId(t, 'Closed task')}`, { status: 'inactive' }));
    await admin.fails(admin.post('/time-entries', { projectId: other.id, taskId: taskId(t, 'Closed task'), employeeId: asha, workDate: day(2), minutes: 30 }), 422, 'task_inactive');
  });

  it('lists with filters and minute totals over every page', async () => {
    const page = await admin.client.get(`/api/v1/time-entries?projectId=${p.id}&pageSize=2`);
    expect(page.status).toBe(200);
    const body = page.body as { data: TimeEntry[]; meta: { total: number; totalMinutes: number; billableMinutes: number; billedMinutes: number; unbilledMinutes: number } };
    expect(body.data).toHaveLength(2);
    // 90 + 30 (internal) + 15 (not billable) + 5 + 600 + 40
    expect(body.meta).toMatchObject({ total: 6, totalMinutes: 780, billableMinutes: 735, billedMinutes: 0, unbilledMinutes: 735 });
    const ashaOnly = await entries(`projectId=${p.id}&employeeId=${asha}&billable=false`);
    expect(ashaOnly.map((e) => e.minutes)).toEqual([30]);
    const range = await entries(`projectId=${p.id}&from=${day(6)}&to=${day(6)}`);
    expect(range.map((e) => e.minutes).sort((a, b) => a - b)).toEqual([40, 600]);
  });
});

describe('invoicing a project-hours project', () => {
  let p: Project;
  let invoiceId: string;

  beforeAll(async () => {
    p = await createProject({
      projectName: 'Brand Book',
      billingMethod: 'project_hours',
      hourlyRate: '1500',
      budgetType: 'hours',
      budgetMinutes: 6000,
      taxRateId: gst18,
      sacCode: '998314',
      tasks: [{ name: 'Design' }, { name: 'Build' }, { name: 'Meetings', billable: false }],
      staff: [{ employeeId: asha }, { employeeId: ravi }],
    });
    await log(p.id, taskId(p, 'Design'), asha, 300, day(12));
    await log(p.id, taskId(p, 'Design'), ravi, 440, day(11));
    await log(p.id, taskId(p, 'Build'), asha, 90, day(10));
    await log(p.id, taskId(p, 'Meetings'), ravi, 60, day(10));
  });

  it('makes one draft invoice with one line per task at the project rate and marks the time billed', async () => {
    const before = await summary(p.id);
    expect(before).toMatchObject({ loggedMinutes: 890, billableMinutes: 830, unbilledMinutes: 830, unbilledValue: '20745.00', unbilledValueComplete: true, invoicedAmount: '0.00' });
    const r = await admin.ok<InvoiceResult>(admin.post(`/projects/${p.id}/invoice`, { invoiceDate: today }), 201);
    expect(r).toMatchObject({ kind: 'time', amount: '20745.00', entriesBilled: 3, minutesBilled: 830, invoice: { status: 'draft', taxableTotal: '20745.00' } });
    invoiceId = r.invoice.id;
    const inv = await invoiceOf(invoiceId);
    expect(inv.customer.id).toBe(customer);
    expect(inv.orderNumber).toBe('Brand Book');
    expect(inv.lines.map((l) => [l.description, l.quantity, l.unit, l.rate, l.hsnSac, l.taxRateId, l.taxableAmount])).toEqual([
      [`Build — 1.50 hrs (${fmt(day(10))})`, '1.5', 'hrs', '1500', '998314', gst18, '2250.00'],
      [`Design — 12.33 hrs (${fmt(day(12))} – ${fmt(day(11))})`, '12.33', 'hrs', '1500', '998314', gst18, '18495.00'],
    ]);
    // Nothing is posted until the invoice is approved in Sales.
    expect(await admin.ok<unknown[]>(admin.get(`/journals?sourceType=invoice&sourceId=${invoiceId}`))).toEqual([]);

    const billed = await entries(`projectId=${p.id}&billing=billed`);
    expect(billed).toHaveLength(3);
    expect(billed.every((e) => e.billed && e.invoice?.id === invoiceId && e.billedRate === '1500')).toBe(true);
    const unbilled = await entries(`projectId=${p.id}&billing=unbilled`);
    expect(unbilled.map((e) => [e.task.name, e.billable])).toEqual([['Meetings', false]]);

    const after = await summary(p.id);
    expect(after).toMatchObject({ billedMinutes: 830, unbilledMinutes: 0, unbilledValue: '0.00', invoicedAmount: '20745.00', budget: { type: 'hours', usedMinutes: 890, percent: '14.83' } });
    expect(after.invoices).toEqual([expect.objectContaining({ invoiceId, invoiceNumber: r.invoice.invoiceNumber, status: 'draft', amount: '20745.00', kind: 'time' })]);
    expect(after.tasks.map((t) => [t.name, t.loggedMinutes, t.unbilledMinutes])).toEqual([
      ['Build', 90, 0],
      ['Design', 740, 0],
      ['Meetings', 60, 0],
    ]);
    const listed = await admin.ok<{ id: string; loggedMinutes: number; unbilledMinutes: number }[]>(admin.get('/projects?search=Brand'));
    expect(listed).toEqual([expect.objectContaining({ id: p.id, loggedMinutes: 890, unbilledMinutes: 0 })]);
  });

  it('refuses a second invoice when nothing is left, and keeps billed time unchanged', async () => {
    await admin.fails(admin.post(`/projects/${p.id}/invoice`, {}), 422, 'nothing_to_invoice');
    await admin.fails(admin.post(`/projects/${p.id}/invoice`, { amount: '100' }), 422, 'amount_not_applicable');
    const [e] = await entries(`projectId=${p.id}&billing=billed`);
    if (!e) throw new Error('entry missing');
    await admin.fails(admin.put(`/time-entries/${e.id}`, { version: e.version, minutes: 10 }), 409, 'INVALID_STATE_TRANSITION');
    await admin.fails(admin.delete(`/time-entries/${e.id}`), 409, 'INVALID_STATE_TRANSITION');
    // A project with live invoices keeps its customer and billing method.
    const fresh = await admin.ok<Project>(admin.get(`/projects/${p.id}`));
    await admin.fails(admin.put(`/projects/${p.id}`, { version: fresh.version, billingMethod: 'task_hours', hourlyRate: null }), 422, 'billing_method_locked');
  });

  it('voiding the invoice frees the time, which can be invoiced again', async () => {
    const draft = await invoiceOf(invoiceId);
    await admin.ok(admin.post(`/invoices/${invoiceId}/approve`, { version: draft.version }));
    await admin.ok(admin.post(`/invoices/${invoiceId}/void`, { reason: 'Wrong period billed' }));
    expect(await entries(`projectId=${p.id}&billing=billed`)).toEqual([]);
    const freed = await summary(p.id);
    expect(freed).toMatchObject({ billedMinutes: 0, unbilledMinutes: 830, invoicedAmount: '0.00' });
    expect(freed.invoices[0]).toMatchObject({ invoiceId, status: 'void' });

    // Freed time can be edited again (and loses its link to the void invoice).
    const [freedEntry] = await entries(`projectId=${p.id}&taskId=${taskId(p, 'Build')}`);
    if (!freedEntry) throw new Error('entry missing');
    const edited = await admin.ok<TimeEntry>(admin.put(`/time-entries/${freedEntry.id}`, { version: freedEntry.version, minutes: 120 }));
    expect(edited).toMatchObject({ minutes: 120, billed: false, invoice: null });

    const again = await admin.ok<InvoiceResult>(admin.post(`/projects/${p.id}/invoice`, {}), 201);
    expect(again).toMatchObject({ amount: '21495.00', entriesBilled: 3, minutesBilled: 860 }); // Build now 2.00 h → 3000
    expect(again.invoice.id).not.toBe(invoiceId);
    const billed = await entries(`projectId=${p.id}&billing=billed`);
    expect(billed.every((e) => e.invoice?.id === again.invoice.id)).toBe(true);
    invoiceId = again.invoice.id;
  });

  it('deleting the draft invoice frees the time', async () => {
    await admin.ok(admin.delete(`/invoices/${invoiceId}`), 204);
    expect(await entries(`projectId=${p.id}&billing=billed`)).toEqual([]);
    const s = await summary(p.id);
    expect(s).toMatchObject({ unbilledMinutes: 860, invoicedAmount: '0.00' });
    expect(s.invoices.map((i) => i.status)).toEqual(['void']);
    const rows = await alphaDb.timeEntry.findMany({ where: { projectId: p.id, billable: true } });
    expect(rows.map((r) => r.invoiceId)).toEqual([null, null, null]);
  });

  it('bills only the requested period', async () => {
    const r = await admin.ok<InvoiceResult>(admin.post(`/projects/${p.id}/invoice`, { from: day(10), to: day(10) }), 201);
    expect(r).toMatchObject({ entriesBilled: 1, minutesBilled: 120, amount: '3000.00' });
    const inv = await invoiceOf(r.invoice.id);
    expect(inv.lines.map((l) => l.description)).toEqual([`Build — 2.00 hrs (${fmt(day(10))})`]);
    await admin.fails(admin.post(`/projects/${p.id}/invoice`, { from: day(10), to: day(10) }), 422, 'nothing_to_invoice');
    await admin.fails(admin.post(`/projects/${p.id}/invoice`, { from: day(1), to: day(5) }), 400, 'VALIDATION_FAILED');
    await admin.ok(admin.delete(`/invoices/${r.invoice.id}`), 204);
  });
});

describe('invoicing task-hours and staff-hours projects', () => {
  it('task hours: one line per task at the task rate; a task without a rate is refused until it has one', async () => {
    const p = await createProject({ billingMethod: 'task_hours', tasks: [{ name: 'Analysis', ratePerHour: '2000' }, { name: 'Support' }], staff: [{ employeeId: asha }] });
    await log(p.id, taskId(p, 'Analysis'), asha, 120, day(4));
    await log(p.id, taskId(p, 'Support'), asha, 30, day(4));
    const s = await summary(p.id);
    expect(s).toMatchObject({ unbilledValue: '4000.00', unbilledValueComplete: false });
    const err = await admin.fails(admin.post(`/projects/${p.id}/invoice`, {}), 422, 'rate_missing');
    expect(err.message).toContain('"Support"');
    expect(await entries(`projectId=${p.id}&billing=billed`)).toEqual([]);
    await admin.ok(admin.put(`/projects/${p.id}/tasks/${taskId(p, 'Support')}`, { ratePerHour: '800' }));
    const r = await admin.ok<InvoiceResult>(admin.post(`/projects/${p.id}/invoice`, {}), 201);
    expect(r).toMatchObject({ amount: '4400.00', entriesBilled: 2 });
    const inv = await invoiceOf(r.invoice.id);
    expect(inv.lines.map((l) => [l.description.split(' — ')[0], l.quantity, l.rate, l.taxableAmount, l.taxRateId])).toEqual([
      ['Analysis', '2', '2000', '4000.00', null],
      ['Support', '0.5', '800', '400.00', null],
    ]);
    const billed = await entries(`projectId=${p.id}&billing=billed`);
    expect(billed.map((e) => [e.task.name, e.billedRate]).sort()).toEqual([
      ['Analysis', '2000'],
      ['Support', '800'],
    ]);
  });

  it('staff hours: one line per staff member at the staff rate; a staff member without a rate is refused', async () => {
    const p = await createProject({ billingMethod: 'staff_hours', tasks: [{ name: 'Consulting' }], staff: [{ employeeId: asha, ratePerHour: '1800' }, { employeeId: ravi }] });
    await log(p.id, taskId(p, 'Consulting'), asha, 60, day(5));
    await log(p.id, taskId(p, 'Consulting'), asha, 30, day(4));
    await log(p.id, taskId(p, 'Consulting'), ravi, 45, day(4));
    const err = await admin.fails(admin.post(`/projects/${p.id}/invoice`, {}), 422, 'rate_missing');
    expect(err.message).toContain('"Ravi Kumar"');
    const ravisRow = p.staff.find((s) => s.employeeId === ravi);
    await admin.ok(admin.put(`/projects/${p.id}/staff/${ravisRow?.id ?? ''}`, { ratePerHour: '1000' }));
    const r = await admin.ok<InvoiceResult>(admin.post(`/projects/${p.id}/invoice`, {}), 201);
    expect(r).toMatchObject({ amount: '3450.00', entriesBilled: 3, minutesBilled: 135 });
    const inv = await invoiceOf(r.invoice.id);
    expect(inv.lines.map((l) => [l.description, l.quantity, l.rate])).toEqual([
      [`Asha Rao — 1.50 hrs (${fmt(day(5))} – ${fmt(day(4))})`, '1.5', '1800'],
      [`Ravi Kumar — 0.75 hrs (${fmt(day(4))})`, '0.75', '1000'],
    ]);
    const s = await summary(p.id);
    expect(s.staff.map((x) => [x.name, x.loggedMinutes, x.billedMinutes])).toEqual([
      ['Asha Rao', 90, 90],
      ['Ravi Kumar', 45, 45],
    ]);
  });
});

describe('invoicing a fixed-cost project', () => {
  it('bills the price in parts, never more than what is left', async () => {
    const p = await createProject({ projectName: 'Annual Audit Support', billingMethod: 'fixed_cost', fixedCostAmount: '100000', taxRateId: gst18, sacCode: '998222', tasks: [{ name: 'Fieldwork' }], staff: [{ employeeId: asha }] });
    await log(p.id, taskId(p, 'Fieldwork'), asha, 240, day(2));
    const first = await admin.ok<InvoiceResult>(admin.post(`/projects/${p.id}/invoice`, { amount: '40000' }), 201);
    expect(first).toMatchObject({ kind: 'fixed', amount: '40000.00', entriesBilled: 0, invoice: { taxableTotal: '40000.00' } });
    const inv = await invoiceOf(first.invoice.id);
    expect(inv.lines.map((l) => [l.description, l.quantity, l.rate, l.hsnSac, l.taxRateId])).toEqual([['Annual Audit Support', '1', '40000', '998222', gst18]]);
    await admin.fails(admin.post(`/projects/${p.id}/invoice`, { amount: '60000.01' }), 422, 'amount_above_remaining');
    await admin.fails(admin.post(`/projects/${p.id}/invoice`, { from: day(5) }), 422, 'period_not_applicable');
    expect((await summary(p.id)).remainingFixedAmount).toBe('60000.00');

    const rest = await admin.ok<InvoiceResult>(admin.post(`/projects/${p.id}/invoice`, {}), 201);
    expect(rest.amount).toBe('60000.00');
    await admin.fails(admin.post(`/projects/${p.id}/invoice`, {}), 422, 'fully_invoiced');
    expect(await summary(p.id)).toMatchObject({ invoicedAmount: '100000.00', remainingFixedAmount: '0.00' });

    const fresh = await admin.ok<Project>(admin.get(`/projects/${p.id}`));
    await admin.fails(admin.put(`/projects/${p.id}`, { version: fresh.version, fixedCostAmount: '90000' }), 422, 'fixed_cost_below_invoiced');
    await admin.fails(admin.put(`/projects/${p.id}`, { version: fresh.version, customerId: (await admin.ok<{ id: string }>(admin.post('/customers', { displayName: unique('Second customer'), gstTreatment: 'consumer', placeOfSupply: '27' }), 201)).id }), 422, 'customer_locked');

    // Deleting the draft gives its part of the price back.
    await admin.ok(admin.delete(`/invoices/${rest.invoice.id}`), 204);
    expect(await summary(p.id)).toMatchObject({ invoicedAmount: '40000.00', remainingFixedAmount: '60000.00' });
    // Time on a fixed-cost project is tracked, never billed.
    expect(await entries(`projectId=${p.id}&billing=billed`)).toEqual([]);
  });
});

describe('concurrency', () => {
  it('two simultaneous invoice calls bill each entry once', async () => {
    const p = await createProject({ billingMethod: 'project_hours', hourlyRate: '1000', tasks: [{ name: 'Dev' }], staff: [{ employeeId: asha }, { employeeId: ravi }] });
    for (const [emp, minutes, n] of [[asha, 60, 7], [ravi, 120, 7], [asha, 30, 8], [ravi, 45, 9]] as const) await log(p.id, taskId(p, 'Dev'), emp, minutes, day(n));
    const results = await Promise.all([admin.post(`/projects/${p.id}/invoice`, {}), admin.post(`/projects/${p.id}/invoice`, {}), admin.post(`/projects/${p.id}/invoice`, {})]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 422, 422]);
    const winner = results.find((r) => r.status === 201)?.body as { data: InvoiceResult };
    expect(winner.data).toMatchObject({ entriesBilled: 4, minutesBilled: 255 });
    const billed = await entries(`projectId=${p.id}&billing=billed`);
    expect(billed).toHaveLength(4);
    expect(new Set(billed.map((e) => e.invoice?.id))).toEqual(new Set([winner.data.invoice.id]));
    expect(await alphaDb.projectInvoice.count({ where: { projectId: p.id } })).toBe(1);
  });

  it('two simultaneous entries cannot push a day past 24 hours', async () => {
    const p = await createProject({ billingMethod: 'project_hours', hourlyRate: '1000', tasks: [{ name: 'Shift' }], staff: [{ employeeId: meera }] });
    const results = await Promise.all([0, 1, 2].map(() => admin.post('/time-entries', { projectId: p.id, taskId: taskId(p, 'Shift'), employeeId: meera, workDate: day(20), minutes: 600 })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 422]);
  });
});

describe('deleting', () => {
  it('refuses to delete projects, tasks and staff with time; deletes them otherwise', async () => {
    const p = await createProject({ billingMethod: 'task_hours', tasks: [{ name: 'Used' }, { name: 'Unused' }], staff: [{ employeeId: asha }, { employeeId: ravi }] });
    await log(p.id, taskId(p, 'Used'), asha, 30, day(3));
    await admin.fails(admin.delete(`/projects/${p.id}`), 409, 'project_in_use');
    await admin.fails(admin.delete(`/projects/${p.id}/tasks/${taskId(p, 'Used')}`), 409, 'task_in_use');
    const ashaRow = p.staff.find((s) => s.employeeId === asha);
    const raviRow = p.staff.find((s) => s.employeeId === ravi);
    await admin.fails(admin.delete(`/projects/${p.id}/staff/${ashaRow?.id ?? ''}`), 409, 'staff_in_use');
    const fresh = await admin.ok<Project>(admin.get(`/projects/${p.id}`));
    await admin.fails(admin.put(`/projects/${p.id}`, { version: fresh.version, tasks: [{ id: taskId(p, 'Unused'), name: 'Unused' }] }), 409, 'task_in_use');
    const noUnused = await admin.ok<Project>(admin.delete(`/projects/${p.id}/tasks/${taskId(p, 'Unused')}`));
    expect(noUnused.tasks.map((t) => t.name)).toEqual(['Used']);
    const noRavi = await admin.ok<Project>(admin.delete(`/projects/${p.id}/staff/${raviRow?.id ?? ''}`));
    expect(noRavi.staff.map((s) => s.name)).toEqual(['Asha Rao']);
    expect(noRavi.tasks.find((t) => t.name === 'Used')?.loggedMinutes).toBe(30);

    const empty = await createProject({ billingMethod: 'task_hours', tasks: [{ name: 'Only' }] });
    await staff.fails(staff.delete(`/projects/${empty.id}`), 403, 'FORBIDDEN');
    await admin.ok(admin.delete(`/projects/${empty.id}`), 204);
    await admin.fails(admin.get(`/projects/${empty.id}`), 404, 'RESOURCE_NOT_FOUND');

    // Unbilled time can be deleted.
    const [e] = await entries(`projectId=${p.id}`);
    await admin.ok(admin.delete(`/time-entries/${e?.id ?? ''}`), 204);
    await admin.ok(admin.delete(`/projects/${p.id}`), 204);
  });
});

describe('permissions', () => {
  it('viewers see projects but cannot log time; staff can; invoicing also needs sales:create', async () => {
    const p = await createProject({ billingMethod: 'project_hours', hourlyRate: '500', tasks: [{ name: 'Task' }], staff: [{ employeeId: ravi }] });
    await viewer.ok(viewer.get(`/projects/${p.id}`));
    await viewer.ok(viewer.get('/time-entries'));
    await viewer.ok(viewer.get('/projects/staff-options'));
    await viewer.fails(viewer.post('/time-entries', { projectId: p.id, taskId: taskId(p, 'Task'), employeeId: ravi, workDate: day(1), minutes: 30 }), 403, 'FORBIDDEN');
    await viewer.fails(viewer.post('/projects', { projectName: 'Viewer project', customerId: customer, billingMethod: 'task_hours' }), 403, 'FORBIDDEN');
    await viewer.fails(viewer.post(`/projects/${p.id}/invoice`, {}), 403, 'FORBIDDEN');

    const e = await log(p.id, taskId(p, 'Task'), ravi, 30, day(1), {}, staff);
    const edited = await staff.ok<TimeEntry>(staff.put(`/time-entries/${e.id}`, { version: e.version, minutes: 45 }));
    expect(edited.minutes).toBe(45);
    await staff.fails(staff.delete(`/time-entries/${e.id}`), 403, 'FORBIDDEN');
    const r = await staff.ok<InvoiceResult>(staff.post(`/projects/${p.id}/invoice`, {}), 201);
    expect(r.amount).toBe('375.00');

    // The invoice endpoint is guarded by BOTH permissions (a role with projects but not sales cannot invoice).
    const spec = (await admin.client.get('/api/docs/openapi.json')).body as { paths: Record<string, Record<string, { 'x-permission'?: string }>> };
    expect(spec.paths['/api/v1/projects/{id}/invoice']?.['post']?.['x-permission']).toBe('projects:create | sales:create');
    expect(spec.paths['/api/v1/time-entries']?.['post']?.['x-permission']).toBe('projects:create');
  });
});

describe('organisation isolation', () => {
  it('never shows or touches another organisation’s projects, time or employees', async () => {
    const p = await createProject({ billingMethod: 'project_hours', hourlyRate: '500', tasks: [{ name: 'Secret' }], staff: [{ employeeId: asha }] });
    const e = await log(p.id, taskId(p, 'Secret'), asha, 30, day(1));
    await beta.fails(beta.get(`/projects/${p.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.get(`/projects/${p.id}/summary`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.put(`/projects/${p.id}`, { version: p.version, description: 'x' }), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.delete(`/projects/${p.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post(`/projects/${p.id}/invoice`, {}), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post(`/projects/${p.id}/tasks`, { name: 'Hack' }), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.get(`/time-entries/${e.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.put(`/time-entries/${e.id}`, { version: e.version, minutes: 1 }), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.delete(`/time-entries/${e.id}`), 404, 'RESOURCE_NOT_FOUND');
    await beta.fails(beta.post('/time-entries', { projectId: p.id, taskId: taskId(p, 'Secret'), employeeId: betaEmployee, workDate: day(1), minutes: 30 }), 422, 'project_unknown');
    expect(await beta.ok<unknown[]>(beta.get('/projects'))).toEqual([]);
    expect(await beta.ok<unknown[]>(beta.get('/time-entries'))).toEqual([]);
    expect((await beta.ok<{ name: string }[]>(beta.get('/projects/staff-options'))).map((o) => o.name)).toEqual(['Beta Person']);
  });
});

describe('outbox and audit', () => {
  it('records project created and invoiced events, and audits time entries', async () => {
    const p = await createProject({ billingMethod: 'project_hours', hourlyRate: '100', tasks: [{ name: 'Ev' }], staff: [{ employeeId: asha }] });
    const e = await log(p.id, taskId(p, 'Ev'), asha, 60, day(1));
    const r = await admin.ok<InvoiceResult>(admin.post(`/projects/${p.id}/invoice`, {}), 201);
    const events = await alphaDb.outboxEvent.findMany({ where: { aggregateId: p.id }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], select: { eventType: true, payload: true } });
    expect(events.map((x) => x.eventType)).toEqual(['projects.project.created', 'projects.project.invoiced']);
    expect(events[1]?.payload).toMatchObject({ invoiceId: r.invoice.id, kind: 'time', amount: '100.00', minutesBilled: 60, entriesBilled: 1 });
    const audit = await admin.ok<{ action: string }[]>(admin.get(`/audit-logs?entityType=time_entry&entityId=${e.id}`));
    expect(audit.map((a) => a.action)).toContain('time_entry.created');
    const projectAudit = await admin.ok<{ action: string }[]>(admin.get(`/audit-logs?entityType=project&entityId=${p.id}`));
    expect(projectAudit.map((a) => a.action)).toEqual(expect.arrayContaining(['project.created', 'project.invoiced']));
  });
});

/** "01 Dec 2026" as in invoice line descriptions. */
function fmt(iso: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [y, m, d] = iso.split('-');
  return `${d ?? ''} ${months[Number(m) - 1] ?? ''} ${y ?? ''}`;
}
