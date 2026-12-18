import { AppError, businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { employeeLookup } from '../../employees/index.js';
import { auditService, diffFields } from '../../security/index.js';
import { fitsInDay, formatDay, hoursText } from '../domain/time-billing.js';
import { ProjectRepository } from '../repositories/project.repository.js';
import { TimeEntryRepository, type MinuteTotals, type TimeEntryFilter, type TimeEntryFull } from '../repositories/time-entry.repository.js';
import type { TimeEntryCreateInput, TimeEntryUpdateInput } from '../validators/project.schema.js';
import { staffDirectory } from './staff-directory.js';

/** Billed = on an invoice that is not void (voiding or deleting the invoice frees the time). */
export const isBilled = (e: { invoice: { status: string } | null }): boolean => e.invoice !== null && e.invoice.status !== 'void';

interface EntryValues {
  projectId: string;
  taskId: string;
  employeeId: string;
  workDate: string;
  minutes: number;
  notes: string | null;
  billable: boolean | undefined;
}

/**
 * Module 12 — time entries. Time is logged in whole minutes by a staff member
 * of an active project, on an active task, for today or an earlier day; one
 * employee's day never exceeds 24 hours (serialised per employee and day).
 * Billed time cannot be changed or deleted until its invoice is voided or the
 * draft deleted.
 */
export class TimeEntryService {
  constructor(
    private readonly repo = new TimeEntryRepository(),
    private readonly projects = new ProjectRepository(),
  ) {}

  async list(ctx: ServiceContext, f: TimeEntryFilter, page: PageQuery): Promise<{ rows: TimeEntryFull[]; total: number; totals: MinuteTotals; names: Map<string, string> }> {
    const r = await this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
    const names = await staffDirectory.names(ctx.db, ctx.organisationId, r.rows.map((e) => e.employeeId));
    return { ...r, names };
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<TimeEntryFull> {
    const e = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!e) throw notFound('Time entry');
    return e;
  }

  async employeeName(ctx: Pick<TxContext, 'db' | 'organisationId'>, employeeId: string): Promise<string> {
    return (await staffDirectory.names(ctx.db, ctx.organisationId, [employeeId])).get(employeeId) ?? 'Employee';
  }

  async create(ctx: ServiceContext, input: TimeEntryCreateInput): Promise<TimeEntryFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const values: EntryValues = { ...input, notes: input.notes ?? null, billable: input.billable };
      const billable = await this.check(txc, values, null);
      const entry = await this.repo.create(tx, {
        organisationId: ctx.organisationId,
        projectId: values.projectId,
        taskId: values.taskId,
        employeeId: values.employeeId,
        workDate: toDbDate(values.workDate),
        minutes: values.minutes,
        notes: values.notes,
        billable,
        createdBy: ctx.actor.userId,
      });
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'time_entry.created',
        entityType: 'time_entry',
        entityId: entry.id,
        metadata: { projectId: entry.projectId, taskId: entry.taskId, employeeId: entry.employeeId, workDate: values.workDate, minutes: entry.minutes, billable },
      });
      return entry;
    });
  }

  /** Edits unbilled time (guarded by version). Time freed by a void invoice loses its link to it. */
  async update(ctx: ServiceContext, id: string, input: TimeEntryUpdateInput): Promise<TimeEntryFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      this.assertUnbilled(before, 'edited');
      const values: EntryValues = {
        projectId: input.projectId ?? before.projectId,
        taskId: input.taskId ?? before.taskId,
        employeeId: input.employeeId ?? before.employeeId,
        workDate: input.workDate ?? fromDbDate(before.workDate),
        minutes: input.minutes ?? before.minutes,
        notes: input.notes === undefined ? before.notes : input.notes,
        // Keep the entry's own choice unless it moves to another task or is set explicitly.
        billable: input.billable ?? (input.taskId && input.taskId !== before.taskId ? undefined : before.billable),
      };
      const billable = await this.check(txc, values, before);
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, input.version, {
          projectId: values.projectId,
          taskId: values.taskId,
          employeeId: values.employeeId,
          workDate: toDbDate(values.workDate),
          minutes: values.minutes,
          notes: values.notes,
          billable,
          ...(before.invoiceId ? { invoiceId: null, billedRate: null } : {}),
        }),
        true,
        'Time entry',
      );
      const after = await this.get(txc, id);
      const view = (e: TimeEntryFull) => ({ projectId: e.projectId, taskId: e.taskId, employeeId: e.employeeId, workDate: fromDbDate(e.workDate), minutes: e.minutes, notes: e.notes, billable: e.billable });
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'time_entry.updated',
        entityType: 'time_entry',
        entityId: id,
        changes: diffFields(view(before), view(after), ['projectId', 'taskId', 'employeeId', 'workDate', 'minutes', 'notes', 'billable']),
      });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const e = await this.locked({ ...ctx, db: tx }, id);
      this.assertUnbilled(e, 'deleted');
      await this.repo.delete(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'time_entry.deleted',
        entityType: 'time_entry',
        entityId: id,
        metadata: { projectId: e.projectId, employeeId: e.employeeId, workDate: fromDbDate(e.workDate), minutes: e.minutes },
      });
    });
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<TimeEntryFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Time entry');
    return this.get(ctx, id);
  }

  private assertUnbilled(e: TimeEntryFull, what: 'edited' | 'deleted'): void {
    if (isBilled(e)) throw invalidTransition('Time entry', 'billed', `${what} (it is on invoice ${e.invoice?.invoiceNumber ?? ''}; void or delete that invoice first)`);
  }

  /**
   * Checks an entry against its project, task, staff and the daily limit, and
   * returns its billable flag (always false on a non-billable task). On edits,
   * an employee or task that has since become inactive may stay on the entry.
   */
  private async check(ctx: TxContext, v: EntryValues, before: TimeEntryFull | null): Promise<boolean> {
    if (v.workDate > todayIst()) throw businessRule('future_date', 'Time cannot be logged for a future date.');
    const project = await this.projects.find(ctx.db, ctx.organisationId, v.projectId);
    if (!project) throw businessRule('project_unknown', 'The project does not exist.', { projectId: v.projectId });
    if (project.status !== 'active') throw businessRule('project_inactive', `Project "${project.projectName}" is inactive; mark it active to log time.`);
    const task = project.tasks.find((t) => t.id === v.taskId);
    if (!task) throw businessRule('task_unknown', `The task is not part of project "${project.projectName}".`, { taskId: v.taskId });
    if (task.status !== 'active' && before?.taskId !== task.id) throw businessRule('task_inactive', `Task "${task.name}" is inactive.`);

    const employeeChanged = !before || before.employeeId !== v.employeeId || before.projectId !== v.projectId;
    let name: string;
    if (employeeChanged) {
      let employee;
      try {
        employee = await employeeLookup.requireActive(ctx, v.employeeId);
      } catch (err) {
        if (err instanceof AppError && err.status === 404) throw businessRule('employee_unknown', 'The employee does not exist.', { employeeId: v.employeeId });
        throw err;
      }
      name = (await staffDirectory.names(ctx.db, ctx.organisationId, [employee.id])).get(employee.id) ?? 'The employee';
      if (!project.staff.some((s) => s.employeeId === v.employeeId)) {
        throw businessRule('not_project_staff', `${name} is not on the staff of project "${project.projectName}". Add them to the project first.`, { employeeId: v.employeeId });
      }
    } else {
      name = await this.employeeName(ctx, v.employeeId);
    }

    await this.repo.lockEmployeeDay(ctx.db, ctx.organisationId, v.employeeId, v.workDate);
    const already = await this.repo.minutesOnDay(ctx.db, ctx.organisationId, v.employeeId, toDbDate(v.workDate), before?.id);
    if (!fitsInDay(already, v.minutes)) {
      throw businessRule('daily_limit_exceeded', `${name} already has ${hoursText(already)} hrs logged on ${formatDay(v.workDate)}; one day cannot exceed 24 hours.`, { loggedMinutes: already });
    }
    return task.billable ? (v.billable ?? true) : false;
  }
}

export const timeEntryService = new TimeEntryService();
