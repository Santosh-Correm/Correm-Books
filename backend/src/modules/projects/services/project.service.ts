import { AppError, businessRule, conflict, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { dec, formatInr } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { moneyOrNull, nameKey, plain, plainOrNull } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Employee, Project, ProjectTask } from '../../../generated/tenant/client.js';
import { accountService } from '../../accounting/index.js';
import { customerService } from '../../customers/index.js';
import { employeeLookup } from '../../employees/index.js';
import { taxRateService } from '../../gst/index.js';
import { auditService, diffFields } from '../../security/index.js';
import { ProjectEvents } from '../events/project.events.js';
import { ProjectRepository, type ProjectFilter, type ProjectFull, type ProjectListRow } from '../repositories/project.repository.js';
import type {
  ProjectCreateInput,
  ProjectUpdateInput,
  StaffInput,
  StaffUpdateInput,
  TaskInput,
  TaskSyncInput,
  TaskUpdateInput,
} from '../validators/project.schema.js';
import { staffDirectory, type EmployeeBrief, type StaffOption } from './staff-directory.js';

registerUniqueConstraint('projects_name_key', 'A project with this name already exists.', 'projectName');
registerUniqueConstraint('projects_code_key', 'A project with this code already exists.', 'projectCode');
registerUniqueConstraint('project_tasks_name_key', 'The project already has a task with this name.', 'name');
registerUniqueConstraint('project_staff_employee_key', 'This employee is already on the project staff.', 'employeeId');

/** A project with logged minutes per task and staff member (detail page). */
export interface ProjectView {
  project: ProjectFull;
  loggedMinutes: number;
  unbilledMinutes: number;
  taskMinutes: Map<string, number>;
  staffMinutes: Map<string, number>;
  employees: Map<string, EmployeeBrief>;
}

type FieldInput = Omit<ProjectCreateInput, 'tasks' | 'staff'>;
type Fields = Required<{ [K in keyof FieldInput]: Exclude<FieldInput[K], undefined> }>;

const AUDITED = [
  'projectName', 'projectCode', 'customerId', 'billingMethod', 'fixedCostAmount', 'hourlyRate', 'budgetType', 'budgetMinutes', 'budgetAmount', 'description',
  'incomeAccountId', 'taxRateId', 'sacCode',
] as const;

/** Stored values of a project in the shape of its input (for merging edits and auditing). */
function fieldsOf(p: Project): Fields {
  return {
    projectName: p.projectName,
    projectCode: p.projectCode,
    customerId: p.customerId,
    billingMethod: p.billingMethod,
    fixedCostAmount: moneyOrNull(p.fixedCostAmount),
    hourlyRate: plainOrNull(p.hourlyRate),
    budgetType: p.budgetType,
    budgetMinutes: p.budgetMinutes,
    budgetAmount: moneyOrNull(p.budgetAmount),
    description: p.description,
    incomeAccountId: p.incomeAccountId,
    taxRateId: p.taxRateId,
    sacCode: p.sacCode,
  };
}

const positive = (v: string | null | undefined): v is string => typeof v === 'string' && dec(v).gt(0);

type BudgetType = Fields['budgetType'];
type WithBudget = { budgetMinutes?: number | null | undefined };

/**
 * Budget hours on tasks apply only to an hours-per-task budget, and on staff
 * only to an hours-per-staff budget: refused when a request sets them for
 * another budget type (stored ones are cleared when the type changes).
 */
function checkListBudgets(budgetType: BudgetType, tasks: readonly WithBudget[] | undefined, staff: readonly WithBudget[] | undefined): void {
  if (budgetType !== 'hours_per_task' && tasks?.some((t) => t.budgetMinutes != null)) {
    throw businessRule('budget_inconsistent', 'Budget hours on tasks apply only when the budget is hours per task.', { field: 'tasks' });
  }
  if (budgetType !== 'hours_per_staff' && staff?.some((s) => s.budgetMinutes != null)) {
    throw businessRule('budget_inconsistent', 'Budget hours on staff apply only when the budget is hours per staff.', { field: 'staff' });
  }
}

/**
 * Billing and budget fields made consistent with the billing method and budget
 * type. A field that does not apply is cleared when it was stored, and refused
 * when the request sets it.
 */
export function resolveFields(input: Partial<FieldInput>, before: Fields | null): Fields {
  const pick = <K extends keyof Fields>(k: K): Fields[K] | null => {
    const v = input[k];
    if (v !== undefined) return v as Fields[K];
    return before ? before[k] : null;
  };
  const billingMethod = input.billingMethod ?? before?.billingMethod;
  const projectName = input.projectName ?? before?.projectName;
  const customerId = input.customerId ?? before?.customerId;
  if (!billingMethod || !projectName || !customerId) throw new Error('project fields incomplete');

  let fixedCostAmount: string | null = null;
  if (billingMethod === 'fixed_cost') {
    fixedCostAmount = pick('fixedCostAmount');
    if (!positive(fixedCostAmount)) throw businessRule('fixed_cost_required', 'Enter the project cost (more than zero) for a fixed-cost project.');
  } else if (input.fixedCostAmount != null) {
    throw businessRule('fixed_cost_not_applicable', 'A project cost applies only to fixed-cost projects.');
  }

  let hourlyRate: string | null = null;
  if (billingMethod === 'project_hours') {
    hourlyRate = pick('hourlyRate');
    if (!positive(hourlyRate)) throw businessRule('hourly_rate_required', 'Enter the hourly rate (more than zero) for a project billed by project hours.');
  } else if (input.hourlyRate != null) {
    throw businessRule('hourly_rate_not_applicable', 'A project hourly rate applies only when billing by project hours; set rates on tasks or staff instead.');
  }

  const budgetType = input.budgetType ?? before?.budgetType ?? 'none';
  let budgetMinutes: number | null = null;
  let budgetAmount: string | null = null;
  if (budgetType === 'hours') {
    budgetMinutes = pick('budgetMinutes');
    if (budgetMinutes === null || budgetMinutes <= 0) throw businessRule('budget_hours_required', 'Enter the budgeted hours (more than zero), or choose no budget.');
  } else if (input.budgetMinutes != null) {
    throw businessRule('budget_inconsistent', 'Budgeted hours apply only to an hours budget.');
  }
  if (budgetType === 'amount') {
    budgetAmount = pick('budgetAmount');
    if (!positive(budgetAmount)) throw businessRule('budget_amount_required', 'Enter the budgeted amount (more than zero), or choose no budget.');
  } else if (input.budgetAmount != null) {
    throw businessRule('budget_inconsistent', 'A budgeted amount applies only to an amount budget.');
  }

  return {
    projectName: projectName.trim(),
    projectCode: pick('projectCode'),
    customerId,
    billingMethod,
    fixedCostAmount,
    hourlyRate,
    budgetType,
    budgetMinutes,
    budgetAmount,
    description: pick('description'),
    incomeAccountId: pick('incomeAccountId'),
    taxRateId: pick('taxRateId'),
    sacCode: pick('sacCode'),
  };
}

function rowOf(f: Fields) {
  return { ...f, nameKey: nameKey(f.projectName) };
}

function checkUniqueNames(names: readonly string[], what: string): void {
  const seen = new Set<string>();
  for (const n of names) {
    const k = nameKey(n);
    if (seen.has(k)) throw businessRule('duplicate_in_list', `${what} "${n.trim()}" is listed twice.`);
    seen.add(k);
  }
}

/** The employee for a new staff assignment: must exist here and be active (unknown ids are a 422, like other references in a body). */
async function activeEmployee(ctx: Pick<TxContext, 'db' | 'organisationId'>, employeeId: string): Promise<Employee> {
  try {
    return await employeeLookup.requireActive(ctx, employeeId);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) throw businessRule('employee_unknown', 'The employee does not exist.', { employeeId });
    throw err;
  }
}

/**
 * Module 12 — projects, their tasks and their staff. A project belongs to an
 * active customer and is billed by one method; its invoice defaults (income
 * account, tax rate, SAC) are validated through their modules. Projects with
 * time or invoices are never deleted (mark them inactive instead); a project's
 * customer and billing method are fixed once it has invoices that are not void.
 */
export class ProjectService {
  constructor(private readonly repo = new ProjectRepository()) {}

  async list(ctx: ServiceContext, f: ProjectFilter, page: PageQuery): Promise<{ rows: ProjectListRow[]; total: number; minutes: Map<string, { logged: number; unbilled: number }> }> {
    const { rows, total } = await this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
    const minutes = await this.repo.minutesByProject(ctx.db, ctx.organisationId, rows.map((r) => r.id));
    return { rows, total, minutes };
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<ProjectFull> {
    const p = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!p) throw notFound('Project');
    return p;
  }

  async view(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<ProjectView> {
    const project = await this.get(ctx, id);
    const rows = await this.repo.minutesByTaskAndEmployee(ctx.db, ctx.organisationId, id);
    const taskMinutes = new Map<string, number>();
    const staffMinutes = new Map<string, number>();
    let loggedMinutes = 0;
    let unbilledMinutes = 0;
    for (const r of rows) {
      taskMinutes.set(r.taskId, (taskMinutes.get(r.taskId) ?? 0) + r.logged);
      staffMinutes.set(r.employeeId, (staffMinutes.get(r.employeeId) ?? 0) + r.logged);
      loggedMinutes += r.logged;
      unbilledMinutes += r.billable - r.billed;
    }
    const employees = await staffDirectory.briefs(ctx.db, ctx.organisationId, project.staff.map((s) => s.employeeId));
    return { project, loggedMinutes, unbilledMinutes, taskMinutes, staffMinutes, employees };
  }

  /** Active employees for staff pickers (id, number, name only). */
  staffOptions(ctx: ServiceContext): Promise<StaffOption[]> {
    return staffDirectory.activeOptions(ctx.db, ctx.organisationId);
  }

  async create(ctx: ServiceContext, input: ProjectCreateInput): Promise<ProjectFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const { tasks = [], staff = [], ...rest } = input;
      const fields = resolveFields(rest, null);
      checkListBudgets(fields.budgetType, tasks, staff);
      await customerService.requireActive(txc, fields.customerId);
      await this.checkInvoiceDefaults(txc, fields, null);
      checkUniqueNames(tasks.map((t) => t.name), 'Task');
      await this.checkNewStaff(txc, staff);
      const project = await this.repo.create(
        tx,
        { ...rowOf(fields), organisationId: ctx.organisationId, status: 'active' },
        tasks.map((t) => this.taskRow(ctx.organisationId, t)),
        staff.map((s) => ({ organisationId: ctx.organisationId, employeeId: s.employeeId, ratePerHour: s.ratePerHour ?? null, budgetMinutes: s.budgetMinutes ?? null })),
      );
      await this.settleBudgets(txc, project.id, fields.budgetType);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'project.created',
        entityType: 'project',
        entityId: project.id,
        metadata: { projectName: project.projectName, billingMethod: project.billingMethod, tasks: tasks.length, staff: staff.length },
      });
      await emitProjectEvent(txc, ProjectEvents.created.eventType, project, `project:${project.id}:created`);
      return project;
    });
  }

  /**
   * Edits a project (guarded by version). When `tasks` / `staff` are given they
   * are the full lists: missing tasks are deleted and missing staff removed —
   * refused for any that has time logged on the project.
   */
  async update(ctx: ServiceContext, id: string, input: ProjectUpdateInput): Promise<ProjectFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.version !== input.version) throw new AppError(409, 'CONCURRENT_UPDATE', 'Project was changed by someone else. Reload it and try again.');
      const { version, tasks, staff, ...rest } = input;
      const beforeFields = fieldsOf(before);
      const fields = resolveFields(rest, beforeFields);
      checkListBudgets(fields.budgetType, tasks, staff);

      const liveInvoices = await this.repo.invoiceCount(tx, ctx.organisationId, id, false);
      if (liveInvoices > 0) {
        if (fields.billingMethod !== before.billingMethod) throw businessRule('billing_method_locked', 'The billing method cannot change once the project has invoices; void them first.');
        if (fields.customerId !== before.customerId) throw businessRule('customer_locked', 'The customer cannot change once the project has invoices; void them first.');
        if (fields.billingMethod === 'fixed_cost' && fields.fixedCostAmount) {
          const invoiced = await this.repo.invoicedAmount(tx, ctx.organisationId, id, 'fixed');
          if (dec(fields.fixedCostAmount).lt(dec(invoiced))) {
            throw businessRule('fixed_cost_below_invoiced', `${formatInr(invoiced)} of the project cost is already invoiced; the cost cannot be lower.`, { invoiced });
          }
        }
      }
      if (fields.customerId !== before.customerId) await customerService.requireActive(txc, fields.customerId);
      await this.checkInvoiceDefaults(txc, fields, beforeFields);

      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, rowOf(fields)), true, 'Project');
      const taskChanges = tasks ? await this.syncTasks(txc, before, tasks) : null;
      const staffChanges = staff ? await this.syncStaff(txc, before, staff) : null;
      const cleared = await this.settleBudgets(txc, id, fields.budgetType);

      const after = await this.get(txc, id);
      const changes = diffFields(beforeFields, fieldsOf(after), AUDITED);
      const metadata = {
        ...(taskChanges ? { tasks: taskChanges } : {}),
        ...(staffChanges ? { staff: staffChanges } : {}),
        ...(cleared.tasks > 0 ? { taskBudgetsCleared: cleared.tasks } : {}),
        ...(cleared.staff > 0 ? { staffBudgetsCleared: cleared.staff } : {}),
      };
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'project.updated',
        entityType: 'project',
        entityId: id,
        changes,
        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
      });
      return after;
    });
  }

  /** Deletes a project without time entries or invoices; others are marked inactive instead. */
  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const p = await this.locked({ ...ctx, db: tx }, id);
      if ((await this.repo.hasTime(tx, ctx.organisationId, id)) || (await this.repo.invoiceCount(tx, ctx.organisationId, id, true)) > 0) {
        throw conflict(`Project "${p.projectName}" has time entries or invoices and cannot be deleted; mark it inactive instead.`, { rule: 'project_in_use' });
      }
      await this.repo.delete(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'project.deleted', entityType: 'project', entityId: id, metadata: { projectName: p.projectName } });
    });
  }

  async setStatus(ctx: ServiceContext, id: string, version: number, status: 'active' | 'inactive'): Promise<ProjectFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status === status) throw invalidTransition('Project', before.status, status);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status }), true, 'Project');
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: status === 'active' ? 'project.activated' : 'project.deactivated',
        entityType: 'project',
        entityId: id,
        changes: { status: { from: before.status, to: status } },
      });
      return this.get(txc, id);
    });
  }

  // ---- tasks ----------------------------------------------------------------------

  async addTask(ctx: ServiceContext, projectId: string, input: TaskInput): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const project = await this.locked(txc, projectId);
      checkListBudgets(project.budgetType, [input], undefined);
      const task = await this.repo.createTask(tx, { ...this.taskRow(ctx.organisationId, input), projectId });
      await this.repo.touch(tx, ctx.organisationId, projectId);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'project.task_added', entityType: 'project', entityId: projectId, metadata: { taskId: task.id, name: task.name } });
    });
  }

  async updateTask(ctx: ServiceContext, projectId: string, taskId: string, input: TaskUpdateInput): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const project = await this.locked(txc, projectId);
      const task = await this.repo.findTask(tx, ctx.organisationId, projectId, taskId);
      if (!task) throw notFound('Task');
      checkListBudgets(project.budgetType, [input], undefined);
      await this.applyTaskUpdate(txc, projectId, task, input);
      await this.settleBudgets(txc, projectId, project.budgetType);
      await this.repo.touch(tx, ctx.organisationId, projectId);
    });
  }

  /** Deletes a task without time; a task with time is marked inactive instead. */
  async deleteTask(ctx: ServiceContext, projectId: string, taskId: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const project = await this.locked(txc, projectId);
      const task = await this.repo.findTask(tx, ctx.organisationId, projectId, taskId);
      if (!task) throw notFound('Task');
      await this.removeTask(txc, projectId, task);
      await this.settleBudgets(txc, projectId, project.budgetType);
      await this.repo.touch(tx, ctx.organisationId, projectId);
    });
  }

  // ---- staff ----------------------------------------------------------------------

  async addStaff(ctx: ServiceContext, projectId: string, input: StaffInput): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const project = await this.locked(txc, projectId);
      checkListBudgets(project.budgetType, undefined, [input]);
      const employee = await activeEmployee(txc, input.employeeId);
      if (await this.repo.findStaffByEmployee(tx, ctx.organisationId, projectId, input.employeeId)) throw conflict('This employee is already on the project staff.', { rule: 'staff_duplicate' });
      const s = await this.repo.createStaff(tx, { organisationId: ctx.organisationId, projectId, employeeId: employee.id, ratePerHour: input.ratePerHour ?? null, budgetMinutes: input.budgetMinutes ?? null });
      await this.repo.touch(tx, ctx.organisationId, projectId);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'project.staff_added', entityType: 'project', entityId: projectId, metadata: { staffId: s.id, employeeId: employee.id } });
    });
  }

  /** Changes a staff member's rate and/or budget (a field left out keeps its value). */
  async updateStaff(ctx: ServiceContext, projectId: string, staffId: string, input: StaffUpdateInput): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const project = await this.locked(txc, projectId);
      const s = await this.repo.findStaff(tx, ctx.organisationId, projectId, staffId);
      if (!s) throw notFound('Staff member');
      checkListBudgets(project.budgetType, undefined, [input]);
      const before = { ratePerHour: plainOrNull(s.ratePerHour), budgetMinutes: s.budgetMinutes };
      const after = {
        ratePerHour: input.ratePerHour === undefined ? before.ratePerHour : input.ratePerHour === null ? null : plain(dec(input.ratePerHour)),
        budgetMinutes: input.budgetMinutes === undefined ? before.budgetMinutes : input.budgetMinutes,
      };
      await this.repo.updateStaff(tx, ctx.organisationId, projectId, staffId, after);
      await this.settleBudgets(txc, projectId, project.budgetType);
      await this.repo.touch(tx, ctx.organisationId, projectId);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'project.staff_updated',
        entityType: 'project',
        entityId: projectId,
        changes: diffFields(before, after, ['ratePerHour', 'budgetMinutes']),
        metadata: { staffId, employeeId: s.employeeId },
      });
    });
  }

  /** Removes a staff member who has not logged time on the project. */
  async deleteStaff(ctx: ServiceContext, projectId: string, staffId: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const project = await this.locked(txc, projectId);
      const s = await this.repo.findStaff(tx, ctx.organisationId, projectId, staffId);
      if (!s) throw notFound('Staff member');
      await this.removeStaff(txc, projectId, s.id, s.employeeId);
      await this.settleBudgets(txc, projectId, project.budgetType);
      await this.repo.touch(tx, ctx.organisationId, projectId);
    });
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<ProjectFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Project');
    return this.get(ctx, id);
  }

  private taskRow(organisationId: number, t: TaskInput) {
    return {
      organisationId,
      name: t.name.trim(),
      nameKey: nameKey(t.name),
      description: t.description ?? null,
      ratePerHour: t.ratePerHour ?? null,
      billable: t.billable ?? true,
      budgetMinutes: t.budgetMinutes ?? null,
    };
  }

  /**
   * Keeps task and staff budgets consistent with the project's budget type
   * (Zoho's "hours per task" / "hours per staff"): budgets that no longer apply
   * are cleared, and an hours-per-task (per-staff) budget needs at least one
   * task (staff member) with budget hours.
   */
  private async settleBudgets(ctx: Pick<TxContext, 'db' | 'organisationId'>, projectId: string, budgetType: BudgetType): Promise<{ tasks: number; staff: number }> {
    const tasks = budgetType === 'hours_per_task' ? 0 : await this.repo.clearTaskBudgets(ctx.db, ctx.organisationId, projectId);
    const staff = budgetType === 'hours_per_staff' ? 0 : await this.repo.clearStaffBudgets(ctx.db, ctx.organisationId, projectId);
    if (budgetType === 'hours_per_task' && (await this.repo.countTaskBudgets(ctx.db, ctx.organisationId, projectId)) === 0) {
      throw businessRule('budget_task_hours_required', 'Enter budget hours for at least one task, or choose another budget type.', { field: 'tasks' });
    }
    if (budgetType === 'hours_per_staff' && (await this.repo.countStaffBudgets(ctx.db, ctx.organisationId, projectId)) === 0) {
      throw businessRule('budget_staff_hours_required', 'Enter budget hours for at least one staff member, or choose another budget type.', { field: 'staff' });
    }
    return { tasks, staff };
  }

  /** Income account and tax rate must be usable for sales (checked when set or changed). */
  private async checkInvoiceDefaults(ctx: TxContext, f: Fields, before: Fields | null): Promise<void> {
    if (f.incomeAccountId && f.incomeAccountId !== before?.incomeAccountId) {
      await accountService.requireUsable(ctx.db, ctx.organisationId, f.incomeAccountId, 'income', 'Income account');
    }
    if (f.taxRateId && f.taxRateId !== before?.taxRateId) await taxRateService.resolveForDocument(ctx.db, ctx.organisationId, [f.taxRateId]);
  }

  private async checkNewStaff(ctx: TxContext, staff: readonly StaffInput[]): Promise<void> {
    const seen = new Set<string>();
    for (const s of staff) {
      if (seen.has(s.employeeId)) throw businessRule('duplicate_in_list', 'An employee is listed twice in the staff.', { employeeId: s.employeeId });
      seen.add(s.employeeId);
      await activeEmployee(ctx, s.employeeId);
    }
  }

  private async applyTaskUpdate(ctx: TxContext, projectId: string, task: ProjectTask, input: TaskUpdateInput): Promise<void> {
    const name = input.name?.trim() ?? task.name;
    const after = {
      name,
      description: input.description === undefined ? task.description : input.description,
      ratePerHour: input.ratePerHour === undefined ? plainOrNull(task.ratePerHour) : input.ratePerHour,
      billable: input.billable ?? task.billable,
      status: input.status ?? task.status,
      budgetMinutes: input.budgetMinutes === undefined ? task.budgetMinutes : input.budgetMinutes,
    };
    const beforeView = { name: task.name, description: task.description, ratePerHour: plainOrNull(task.ratePerHour), billable: task.billable, status: task.status, budgetMinutes: task.budgetMinutes };
    const changes = diffFields(beforeView, after, ['name', 'description', 'ratePerHour', 'billable', 'status', 'budgetMinutes']);
    if (!changes) return;
    await this.repo.updateTask(ctx.db, ctx.organisationId, projectId, task.id, { ...after, nameKey: nameKey(name) });
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'project.task_updated', entityType: 'project', entityId: projectId, changes, metadata: { taskId: task.id } });
  }

  private async removeTask(ctx: TxContext, projectId: string, task: ProjectTask): Promise<void> {
    if (await this.repo.taskHasTime(ctx.db, ctx.organisationId, task.id)) {
      throw conflict(`Task "${task.name}" has time logged and cannot be deleted; mark it inactive instead.`, { rule: 'task_in_use', taskId: task.id });
    }
    await this.repo.deleteTask(ctx.db, ctx.organisationId, projectId, task.id);
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'project.task_deleted', entityType: 'project', entityId: projectId, metadata: { taskId: task.id, name: task.name } });
  }

  private async removeStaff(ctx: TxContext, projectId: string, staffId: string, employeeId: string): Promise<void> {
    if (await this.repo.employeeHasTime(ctx.db, ctx.organisationId, projectId, employeeId)) {
      const names = await staffDirectory.names(ctx.db, ctx.organisationId, [employeeId]);
      throw conflict(`${names.get(employeeId) ?? 'This employee'} has logged time on the project and cannot be removed from its staff.`, { rule: 'staff_in_use', employeeId });
    }
    await this.repo.deleteStaff(ctx.db, ctx.organisationId, projectId, staffId);
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'project.staff_removed', entityType: 'project', entityId: projectId, metadata: { staffId, employeeId } });
  }

  /** Full task list from the edit form: delete the missing ones, update the rest, add the new ones. */
  private async syncTasks(ctx: TxContext, before: ProjectFull, tasks: readonly TaskSyncInput[]): Promise<{ added: number; updated: number; deleted: number }> {
    checkUniqueNames(tasks.map((t) => t.name), 'Task');
    const existing = new Map(before.tasks.map((t) => [t.id, t]));
    const kept = new Set<string>();
    for (const t of tasks) {
      if (!t.id) continue;
      if (!existing.has(t.id)) throw businessRule('task_unknown', `Task "${t.name}" is not part of this project.`, { taskId: t.id });
      if (kept.has(t.id)) throw businessRule('duplicate_in_list', `Task "${t.name}" is listed twice.`);
      kept.add(t.id);
    }
    let deleted = 0;
    for (const t of before.tasks) {
      if (kept.has(t.id)) continue;
      await this.removeTask(ctx, before.id, t);
      deleted++;
    }
    let updated = 0;
    let added = 0;
    for (const t of tasks) {
      const current = t.id ? existing.get(t.id) : undefined;
      if (current) {
        await this.applyTaskUpdate(ctx, before.id, current, {
          name: t.name,
          description: t.description ?? null,
          ratePerHour: t.ratePerHour ?? null,
          billable: t.billable ?? current.billable,
          status: t.status ?? current.status,
          budgetMinutes: t.budgetMinutes ?? null,
        });
        updated++;
      } else {
        await this.repo.createTask(ctx.db, { ...this.taskRow(ctx.organisationId, t), projectId: before.id, status: t.status ?? 'active' });
        added++;
      }
    }
    return { added, updated, deleted };
  }

  /** Full staff list from the edit form, matched by employee. */
  private async syncStaff(ctx: TxContext, before: ProjectFull, staff: readonly StaffInput[]): Promise<{ added: number; updated: number; removed: number }> {
    const seen = new Set<string>();
    for (const s of staff) {
      if (seen.has(s.employeeId)) throw businessRule('duplicate_in_list', 'An employee is listed twice in the staff.', { employeeId: s.employeeId });
      seen.add(s.employeeId);
    }
    const existing = new Map(before.staff.map((s) => [s.employeeId, s]));
    let removed = 0;
    for (const s of before.staff) {
      if (seen.has(s.employeeId)) continue;
      await this.removeStaff(ctx, before.id, s.id, s.employeeId);
      removed++;
    }
    let added = 0;
    let updated = 0;
    for (const s of staff) {
      const current = existing.get(s.employeeId);
      const rate = s.ratePerHour ?? null;
      const budgetMinutes = s.budgetMinutes ?? null;
      if (current) {
        if (plainOrNull(current.ratePerHour) !== (rate === null ? null : plain(dec(rate))) || current.budgetMinutes !== budgetMinutes) {
          await this.repo.updateStaff(ctx.db, ctx.organisationId, before.id, current.id, { ratePerHour: rate, budgetMinutes });
          updated++;
        }
      } else {
        await activeEmployee(ctx, s.employeeId);
        await this.repo.createStaff(ctx.db, { organisationId: ctx.organisationId, projectId: before.id, employeeId: s.employeeId, ratePerHour: rate, budgetMinutes });
        added++;
      }
    }
    return { added, updated, removed };
  }

}

/** Writes a project event to the outbox in the caller's transaction. */
export async function emitProjectEvent(ctx: TxContext, eventType: string, p: Project, key: string, extra: Record<string, unknown> = {}): Promise<void> {
  await emitEvent(ctx.db, ctx.organisationId, {
    eventType,
    aggregateType: 'project',
    aggregateId: p.id,
    idempotencyKey: key,
    correlationId: ctx.actor.requestId,
    payload: { projectId: p.id, projectName: p.projectName, customerId: p.customerId, billingMethod: p.billingMethod, status: p.status, ...extra },
  });
}

export const projectService = new ProjectService();
