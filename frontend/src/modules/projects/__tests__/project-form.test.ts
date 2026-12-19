import { describe, expect, it } from 'vitest';
import type { Project } from '../api';
import { cloneToForm, copyName, emptyProjectForm, emptyTask, projectFormSchema, projectToForm, toCreateBody, toUpdateBody, type ProjectFormValues } from '../lib/project-form';

const project: Project = {
  id: 'p1',
  projectName: 'Website redesign',
  projectCode: 'WEB-1',
  customer: { id: 'c1', displayName: 'Acme Traders' },
  billingMethod: 'task_hours',
  status: 'active',
  budgetType: 'hours',
  loggedMinutes: 900,
  unbilledMinutes: 300,
  version: 4,
  fixedCostAmount: null,
  hourlyRate: null,
  budgetMinutes: 7230,
  budgetAmount: null,
  description: 'New site',
  incomeAccountId: 'a1',
  taxRateId: 't1',
  sacCode: '998314',
  tasks: [
    { id: 't-1', name: 'Design', description: null, ratePerHour: '1500', billable: true, status: 'active', budgetMinutes: null, loggedMinutes: 600 },
    { id: 't-2', name: 'Old work', description: 'kept', ratePerHour: null, billable: false, status: 'inactive', budgetMinutes: null, loggedMinutes: 300 },
  ],
  staff: [
    { id: 's-1', employeeId: 'e1', employeeNumber: 'EMP-1', name: 'Asha Rao', employeeActive: true, ratePerHour: '1200.50', budgetMinutes: null, loggedMinutes: 900 },
    { id: 's-2', employeeId: 'e2', employeeNumber: 'EMP-2', name: 'Left Already', employeeActive: false, ratePerHour: null, budgetMinutes: null, loggedMinutes: 0 },
  ],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

const valid = (over: Partial<ProjectFormValues>): ProjectFormValues => ({ ...emptyProjectForm({ customerId: 'c1' }), projectName: 'P', billingMethod: 'task_hours', ...over });
const issues = (v: ProjectFormValues) => {
  const r = projectFormSchema.safeParse(v);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('project form rules (as the backend checks them)', () => {
  it('needs a name and a customer', () => {
    expect(issues(emptyProjectForm())).toEqual(expect.arrayContaining([expect.stringMatching(/^projectName:/), expect.stringMatching(/^customerId:/)]));
  });

  it('needs the price of a fixed-cost project and the rate of a project-hours one', () => {
    expect(issues(valid({ billingMethod: 'fixed_cost', fixedCostAmount: '' }))).toEqual([expect.stringMatching(/^fixedCostAmount:/)]);
    expect(issues(valid({ billingMethod: 'fixed_cost', fixedCostAmount: '0.00' }))).toEqual([expect.stringMatching(/^fixedCostAmount:/)]);
    expect(issues(valid({ billingMethod: 'fixed_cost', fixedCostAmount: '₹ 50,000.50' }))).toEqual([]);
    expect(issues(valid({ billingMethod: 'project_hours', hourlyRate: '' }))).toEqual([expect.stringMatching(/^hourlyRate:/)]);
    expect(issues(valid({ billingMethod: 'project_hours', hourlyRate: '1200.12345' }))).toEqual([expect.stringMatching(/^hourlyRate:/)]);
    expect(issues(valid({ billingMethod: 'project_hours', hourlyRate: '1200.1234' }))).toEqual([]);
    expect(issues(valid({ billingMethod: 'task_hours' }))).toEqual([]);
  });

  it('checks the budget, the code, the SAC and task names', () => {
    expect(issues(valid({ budgetType: 'hours', budgetHours: 'lots' }))).toEqual([expect.stringMatching(/^budgetHours:/)]);
    expect(issues(valid({ budgetType: 'hours', budgetHours: '120:30' }))).toEqual([]);
    expect(issues(valid({ budgetType: 'amount', budgetAmount: '0' }))).toEqual([expect.stringMatching(/^budgetAmount:/)]);
    expect(issues(valid({ projectCode: '-bad' }))).toEqual([expect.stringMatching(/^projectCode:/)]);
    expect(issues(valid({ sacCode: '12345' }))).toEqual([expect.stringMatching(/^sacCode:/)]);
    expect(issues(valid({ tasks: [{ ...emptyTask(), name: 'Design' }, { ...emptyTask(), name: ' design ' }] }))).toEqual(['tasks.1.name: Another task already has this name']);
    expect(issues(valid({ tasks: [{ ...emptyTask(), name: 'Design', ratePerHour: '1.23456' }] }))).toEqual(['tasks.0.ratePerHour: Up to 4 decimals']);
  });

  it('hours per task needs budget hours on at least one task, each readable', () => {
    expect(issues(valid({ budgetType: 'hours_per_task', tasks: [{ ...emptyTask(), name: 'Design' }] }))).toEqual(['tasks: Enter budget hours for at least one task, or choose another budget.']);
    expect(issues(valid({ budgetType: 'hours_per_task', tasks: [{ ...emptyTask(), name: 'Design', budgetHours: 'soon' }] }))).toEqual([
      'tasks.0.budgetHours: Hours (12) or hours and minutes (12:30)',
      'tasks: Enter budget hours for at least one task, or choose another budget.',
    ]);
    expect(issues(valid({ budgetType: 'hours_per_task', tasks: [{ ...emptyTask(), name: 'Design', budgetHours: '12:30' }, { ...emptyTask(), name: 'Review' }] }))).toEqual([]);
    // Budget hours typed for another budget type are ignored (they are not sent).
    expect(issues(valid({ budgetType: 'none', tasks: [{ ...emptyTask(), name: 'Design', budgetHours: 'soon' }] }))).toEqual([]);
  });

  it('hours per staff needs budget hours for at least one staff member', () => {
    const member = { employeeId: 'e1', name: 'Asha', employeeNumber: 'EMP-1', employeeActive: true, ratePerHour: '', budgetHours: '', loggedMinutes: 0 };
    expect(issues(valid({ budgetType: 'hours_per_staff', staff: [member] }))).toEqual(['staff: Enter budget hours for at least one staff member, or choose another budget.']);
    expect(issues(valid({ budgetType: 'hours_per_staff', staff: [{ ...member, budgetHours: '40' }] }))).toEqual([]);
    expect(issues(valid({ budgetType: 'hours_per_staff', staff: [{ ...member, budgetHours: '999999:59' }] }))).toEqual([]);
    // More than six digits of hours is not a duration the form reads.
    expect(issues(valid({ budgetType: 'hours_per_staff', staff: [{ ...member, budgetHours: '2000000' }] }))).toEqual([
      'staff.0.budgetHours: Hours (12) or hours and minutes (12:30)',
      'staff: Enter budget hours for at least one staff member, or choose another budget.',
    ]);
  });
});

describe('request bodies', () => {
  it('sends only the fields of the chosen billing method and budget', () => {
    const body = toCreateBody(
      valid({
        projectName: ' Audit ',
        billingMethod: 'project_hours',
        hourlyRate: '01,500',
        fixedCostAmount: '999',
        budgetType: 'hours',
        budgetHours: '10:30',
        budgetAmount: '5',
        tasks: [{ ...emptyTask(), name: 'Field work', ratePerHour: 'abc' }],
      }),
    );
    expect(body).toMatchObject({ projectName: 'Audit', projectCode: null, customerId: 'c1', billingMethod: 'project_hours', hourlyRate: '1500', fixedCostAmount: null, budgetType: 'hours', budgetMinutes: 630, budgetAmount: null, sacCode: null });
    expect(body.tasks).toEqual([{ name: 'Field work', description: null, ratePerHour: null, billable: true, budgetMinutes: null }]);
    expect(body.staff).toEqual([]);
  });

  it('sends task or staff budget minutes only with their budget type', () => {
    const tasks = [{ ...emptyTask(), name: 'Design', budgetHours: '12:30' }, { ...emptyTask(), name: 'Review', budgetHours: '1.5' }];
    const staff = [{ employeeId: 'e1', name: 'Asha', employeeNumber: 'EMP-1', employeeActive: true, ratePerHour: '', budgetHours: '40', loggedMinutes: 0 }];
    const perTask = toCreateBody(valid({ budgetType: 'hours_per_task', tasks, staff }));
    expect(perTask).toMatchObject({ budgetType: 'hours_per_task', budgetMinutes: null, budgetAmount: null });
    expect(perTask.tasks?.map((t) => t.budgetMinutes)).toEqual([750, 90]);
    expect(perTask.staff?.map((s) => s.budgetMinutes)).toEqual([null]);
    const perStaff = toCreateBody(valid({ budgetType: 'hours_per_staff', tasks, staff }));
    expect(perStaff.tasks?.map((t) => t.budgetMinutes)).toEqual([null, null]);
    expect(perStaff.staff?.map((s) => s.budgetMinutes)).toEqual([2400]);
    // Switching to another budget type sends no task or staff budgets (the backend clears the stored ones).
    expect(toCreateBody(valid({ budgetType: 'hours', budgetHours: '10', tasks, staff })).tasks?.map((t) => t.budgetMinutes)).toEqual([null, null]);
  });

  it('shows saved task and staff budgets as h:mm', () => {
    const p: Project = {
      ...project,
      budgetType: 'hours_per_task',
      budgetMinutes: null,
      tasks: project.tasks.map((t, i) => ({ ...t, budgetMinutes: i === 0 ? 750 : null })),
    };
    const form = projectToForm(p);
    expect(form.tasks.map((t) => t.budgetHours)).toEqual(['12:30', '']);
    expect(toUpdateBody(form, p.version).tasks?.map((t) => t.budgetMinutes)).toEqual([750, null]);
  });

  it('round-trips a project into an edit with ids, statuses and the version', () => {
    const form = projectToForm(project, '4000 · Sales');
    expect(form.budgetHours).toBe('120:30');
    expect(form.incomeAccountLabel).toBe('4000 · Sales');
    const body = toUpdateBody(form, project.version);
    expect(body.version).toBe(4);
    expect(body.budgetMinutes).toBe(7230);
    expect(body.tasks).toEqual([
      { id: 't-1', name: 'Design', description: null, ratePerHour: '1500', billable: true, budgetMinutes: null, status: 'active' },
      { id: 't-2', name: 'Old work', description: 'kept', ratePerHour: null, billable: false, budgetMinutes: null, status: 'inactive' },
    ]);
    expect(body.staff).toEqual([{ employeeId: 'e1', ratePerHour: '1200.50', budgetMinutes: null }, { employeeId: 'e2', ratePerHour: null, budgetMinutes: null }]);
  });
});

describe('clone project', () => {
  it('copies customer, billing, budget, active tasks and active staff, but no code, ids or time', () => {
    const c = cloneToForm(project);
    expect(c.projectName).toBe('Website redesign (copy)');
    expect(c.projectCode).toBe('');
    expect(c.customerId).toBe('c1');
    expect(c.customerLabel).toBe('Acme Traders');
    expect(c.billingMethod).toBe('task_hours');
    expect(c.budgetHours).toBe('120:30');
    expect(c.sacCode).toBe('998314');
    expect(c.tasks).toEqual([{ name: 'Design', description: '', ratePerHour: '1500', billable: true, status: 'active', budgetHours: '', loggedMinutes: 0 }]);
    expect(c.staff.map((s) => s.employeeId)).toEqual(['e1']);
    expect(c.staff[0]?.loggedMinutes).toBe(0);
    const body = toCreateBody(c);
    expect(body.tasks).toEqual([{ name: 'Design', description: null, ratePerHour: '1500', billable: true, budgetMinutes: null }]);
    expect(issues(c)).toEqual([]);
  });

  it('keeps the copy name within 100 characters', () => {
    const long = 'x'.repeat(100);
    expect(copyName(long)).toHaveLength(100);
    expect(copyName(long).endsWith(' (copy)')).toBe(true);
  });
});
