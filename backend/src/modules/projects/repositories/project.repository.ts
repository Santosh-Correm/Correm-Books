import { money } from '../../../common/utils/db-values.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import { Prisma, type Project, type ProjectBillingMethod, type ProjectInvoiceKind, type ProjectStaff, type ProjectStatus, type ProjectTask } from '../../../generated/tenant/client.js';

export type ProjectFull = Project & {
  customer: { id: string; displayName: string };
  tasks: ProjectTask[];
  staff: ProjectStaff[];
};

export type ProjectListRow = Project & { customer: { id: string; displayName: string } };

export interface ProjectFilter {
  status?: ProjectStatus | undefined;
  customerId?: string | undefined;
  billingMethod?: ProjectBillingMethod | undefined;
  search?: string | undefined;
}

/** Minutes of one (task, employee) pair of a project; billed = on an invoice that is not void. */
export interface MinutesRow {
  taskId: string;
  employeeId: string;
  logged: number;
  billable: number;
  billed: number;
}

export interface ProjectInvoiceRow {
  id: string;
  kind: ProjectInvoiceKind;
  amount: Prisma.Decimal;
  createdAt: Date;
  invoice: { id: string; invoiceNumber: string; invoiceDate: Date; status: string; total: Prisma.Decimal };
}

const PARTY = { select: { id: true, displayName: true } } as const;
const FULL = {
  customer: PARTY,
  tasks: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] },
  staff: { orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }] },
};

export class ProjectRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<ProjectFull | null> {
    return db.project.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the project row until the transaction ends (edits, task/staff changes and invoicing serialise on it). */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM projects WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: ProjectFilter, skip: number, take: number): Promise<{ rows: ProjectListRow[]; total: number }> {
    const where: Prisma.ProjectWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.customerId ? { customerId: f.customerId } : {}),
      ...(f.billingMethod ? { billingMethod: f.billingMethod } : {}),
      ...(f.search ? { OR: [{ projectName: { contains: f.search, mode: 'insensitive' } }, { projectCode: { contains: f.search, mode: 'insensitive' } }] } : {}),
    };
    const rows = await db.project.findMany({ where, include: { customer: PARTY }, orderBy: [{ projectName: 'asc' }, { id: 'asc' }], skip, take });
    const total = await db.project.count({ where });
    return { rows, total };
  }

  create(
    db: TenantDb,
    data: Omit<Prisma.ProjectUncheckedCreateInput, 'tasks' | 'staff' | 'timeEntries' | 'invoices'>,
    tasks: Omit<Prisma.ProjectTaskCreateManyInput, 'projectId'>[],
    staff: Omit<Prisma.ProjectStaffCreateManyInput, 'projectId'>[],
  ): Promise<ProjectFull> {
    return db.project.create({
      data: { ...data, tasks: { createMany: { data: tasks } }, staff: { createMany: { data: staff } } },
      include: FULL,
    });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.ProjectUncheckedUpdateManyInput): Promise<number> {
    return (await db.project.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  /** Marks the project changed (task / staff edits), so a stale edit form is refused. */
  async touch(db: TenantDb, organisationId: number, id: string): Promise<void> {
    await db.project.updateMany({ where: { id, organisationId }, data: { version: { increment: 1 } } });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.project.deleteMany({ where: { id, organisationId } })).count;
  }

  async hasTime(db: TenantDb, organisationId: number, projectId: string): Promise<boolean> {
    return (await db.timeEntry.count({ where: { organisationId, projectId }, take: 1 })) > 0;
  }

  /** Invoices made from the project (void ones too when `includeVoid`). */
  async invoiceCount(db: TenantDb, organisationId: number, projectId: string, includeVoid: boolean): Promise<number> {
    return db.projectInvoice.count({ where: { organisationId, projectId, ...(includeVoid ? {} : { invoice: { is: { status: { not: 'void' } } } }) } });
  }

  /** Σ amount (before tax) of the project's invoices that are not void, optionally of one kind. */
  async invoicedAmount(db: TenantDb, organisationId: number, projectId: string, kind?: ProjectInvoiceKind): Promise<string> {
    const r = await db.projectInvoice.aggregate({
      where: { organisationId, projectId, ...(kind ? { kind } : {}), invoice: { is: { status: { not: 'void' } } } },
      _sum: { amount: true },
    });
    return r._sum.amount ? money(r._sum.amount) : '0.00';
  }

  invoices(db: TenantDb, organisationId: number, projectId: string): Promise<ProjectInvoiceRow[]> {
    return db.projectInvoice.findMany({
      where: { organisationId, projectId },
      select: { id: true, kind: true, amount: true, createdAt: true, invoice: { select: { id: true, invoiceNumber: true, invoiceDate: true, status: true, total: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  async addInvoice(db: TenantDb, data: Prisma.ProjectInvoiceUncheckedCreateInput): Promise<void> {
    await db.projectInvoice.create({ data });
  }

  /** Logged and unbilled (billable, not on a live invoice) minutes per project. */
  async minutesByProject(db: TenantDb, organisationId: number, projectIds: readonly string[]): Promise<Map<string, { logged: number; unbilled: number }>> {
    if (projectIds.length === 0) return new Map();
    const rows = await db.$queryRaw<{ projectId: string; logged: number; unbilled: number }[]>(Prisma.sql`
      SELECT te.project_id AS "projectId",
             COALESCE(SUM(te.minutes), 0)::int AS logged,
             COALESCE(SUM(te.minutes) FILTER (WHERE te.billable AND (te.invoice_id IS NULL OR i.status = 'void')), 0)::int AS unbilled
        FROM time_entries te
        LEFT JOIN invoices i ON i.id = te.invoice_id
       WHERE te.organisation_id = ${organisationId}
         AND te.project_id IN (${Prisma.join(projectIds.map((id) => Prisma.sql`${id}::uuid`))})
       GROUP BY te.project_id`);
    return new Map(rows.map((r) => [r.projectId, { logged: r.logged, unbilled: r.unbilled }]));
  }

  /** Minutes of a project per (task, employee). */
  minutesByTaskAndEmployee(db: TenantDb, organisationId: number, projectId: string): Promise<MinutesRow[]> {
    return db.$queryRaw<MinutesRow[]>(Prisma.sql`
      SELECT te.task_id AS "taskId", te.employee_id AS "employeeId",
             COALESCE(SUM(te.minutes), 0)::int AS logged,
             COALESCE(SUM(te.minutes) FILTER (WHERE te.billable), 0)::int AS billable,
             COALESCE(SUM(te.minutes) FILTER (WHERE te.invoice_id IS NOT NULL AND i.status <> 'void'), 0)::int AS billed
        FROM time_entries te
        LEFT JOIN invoices i ON i.id = te.invoice_id
       WHERE te.organisation_id = ${organisationId} AND te.project_id = ${projectId}::uuid
       GROUP BY te.task_id, te.employee_id`);
  }

  // ---- task and staff budgets -----------------------------------------------------

  /** Clears the budget of every task (the project no longer budgets hours per task). */
  async clearTaskBudgets(db: TenantDb, organisationId: number, projectId: string): Promise<number> {
    return (await db.projectTask.updateMany({ where: { organisationId, projectId, budgetMinutes: { not: null } }, data: { budgetMinutes: null } })).count;
  }

  /** Clears the budget of every staff member (the project no longer budgets hours per staff). */
  async clearStaffBudgets(db: TenantDb, organisationId: number, projectId: string): Promise<number> {
    return (await db.projectStaff.updateMany({ where: { organisationId, projectId, budgetMinutes: { not: null } }, data: { budgetMinutes: null } })).count;
  }

  countTaskBudgets(db: TenantDb, organisationId: number, projectId: string): Promise<number> {
    return db.projectTask.count({ where: { organisationId, projectId, budgetMinutes: { not: null } } });
  }

  countStaffBudgets(db: TenantDb, organisationId: number, projectId: string): Promise<number> {
    return db.projectStaff.count({ where: { organisationId, projectId, budgetMinutes: { not: null } } });
  }

  // ---- tasks ----------------------------------------------------------------------

  findTask(db: TenantDb, organisationId: number, projectId: string, taskId: string): Promise<ProjectTask | null> {
    return db.projectTask.findFirst({ where: { id: taskId, projectId, organisationId } });
  }

  createTask(db: TenantDb, data: Prisma.ProjectTaskUncheckedCreateInput): Promise<ProjectTask> {
    return db.projectTask.create({ data });
  }

  async updateTask(db: TenantDb, organisationId: number, projectId: string, taskId: string, data: Prisma.ProjectTaskUncheckedUpdateManyInput): Promise<void> {
    await db.projectTask.updateMany({ where: { id: taskId, projectId, organisationId }, data });
  }

  async deleteTask(db: TenantDb, organisationId: number, projectId: string, taskId: string): Promise<void> {
    await db.projectTask.deleteMany({ where: { id: taskId, projectId, organisationId } });
  }

  async taskHasTime(db: TenantDb, organisationId: number, taskId: string): Promise<boolean> {
    return (await db.timeEntry.count({ where: { organisationId, taskId }, take: 1 })) > 0;
  }

  // ---- staff ----------------------------------------------------------------------

  findStaff(db: TenantDb, organisationId: number, projectId: string, staffId: string): Promise<ProjectStaff | null> {
    return db.projectStaff.findFirst({ where: { id: staffId, projectId, organisationId } });
  }

  findStaffByEmployee(db: TenantDb, organisationId: number, projectId: string, employeeId: string): Promise<ProjectStaff | null> {
    return db.projectStaff.findFirst({ where: { projectId, employeeId, organisationId } });
  }

  createStaff(db: TenantDb, data: Prisma.ProjectStaffUncheckedCreateInput): Promise<ProjectStaff> {
    return db.projectStaff.create({ data });
  }

  async updateStaff(db: TenantDb, organisationId: number, projectId: string, staffId: string, data: Prisma.ProjectStaffUncheckedUpdateManyInput): Promise<void> {
    await db.projectStaff.updateMany({ where: { id: staffId, projectId, organisationId }, data });
  }

  async deleteStaff(db: TenantDb, organisationId: number, projectId: string, staffId: string): Promise<void> {
    await db.projectStaff.deleteMany({ where: { id: staffId, projectId, organisationId } });
  }

  async employeeHasTime(db: TenantDb, organisationId: number, projectId: string, employeeId: string): Promise<boolean> {
    return (await db.timeEntry.count({ where: { organisationId, projectId, employeeId }, take: 1 })) > 0;
  }
}
