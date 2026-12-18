import type { TenantDb } from '../../../database/prisma-client.js';
import { Prisma, type TimeEntry } from '../../../generated/tenant/client.js';

/** A time entry is billed while it is on an invoice that is not void. */
export const BILLED: Prisma.TimeEntryWhereInput = { invoice: { is: { status: { not: 'void' } } } };
export const UNBILLED: Prisma.TimeEntryWhereInput = { OR: [{ invoiceId: null }, { invoice: { is: { status: 'void' } } }] };

export type TimeEntryFull = TimeEntry & {
  project: { id: string; projectName: string; projectCode: string | null; status: string; customerId: string };
  task: { id: string; name: string };
  invoice: { id: string; invoiceNumber: string; status: string } | null;
};

export interface TimeEntryFilter {
  projectId?: string | undefined;
  employeeId?: string | undefined;
  taskId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  billing?: 'billed' | 'unbilled' | undefined;
  billable?: boolean | undefined;
}

export interface MinuteTotals {
  totalMinutes: number;
  billableMinutes: number;
  billedMinutes: number;
  unbilledMinutes: number;
}

const FULL = {
  project: { select: { id: true, projectName: true, projectCode: true, status: true, customerId: true } },
  task: { select: { id: true, name: true } },
  invoice: { select: { id: true, invoiceNumber: true, status: true } },
} as const;

export class TimeEntryRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<TimeEntryFull | null> {
    return db.timeEntry.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM time_entries WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: TimeEntryFilter, skip: number, take: number): Promise<{ rows: TimeEntryFull[]; total: number; totals: MinuteTotals }> {
    const and: Prisma.TimeEntryWhereInput[] = [];
    if (f.billing === 'billed') and.push(BILLED);
    if (f.billing === 'unbilled') and.push(UNBILLED);
    const where: Prisma.TimeEntryWhereInput = {
      organisationId,
      ...(f.projectId ? { projectId: f.projectId } : {}),
      ...(f.employeeId ? { employeeId: f.employeeId } : {}),
      ...(f.taskId ? { taskId: f.taskId } : {}),
      ...(f.billable === undefined ? {} : { billable: f.billable }),
      ...(f.from || f.to ? { workDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(and.length > 0 ? { AND: and } : {}),
    };
    const rows = await db.timeEntry.findMany({ where, include: FULL, orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip, take });
    const total = await db.timeEntry.count({ where });
    const sumOf = async (extra: Prisma.TimeEntryWhereInput) => (await db.timeEntry.aggregate({ where: { AND: [where, extra] }, _sum: { minutes: true } }))._sum.minutes ?? 0;
    const totalMinutes = await sumOf({});
    const billableMinutes = await sumOf({ billable: true });
    const billedMinutes = await sumOf(BILLED);
    // Billed time is always billable (database check), so what is left of billable time is unbilled.
    return { rows, total, totals: { totalMinutes, billableMinutes, billedMinutes, unbilledMinutes: billableMinutes - billedMinutes } };
  }

  create(db: TenantDb, data: Prisma.TimeEntryUncheckedCreateInput): Promise<TimeEntryFull> {
    return db.timeEntry.create({ data, include: FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.TimeEntryUncheckedUpdateManyInput): Promise<number> {
    return (await db.timeEntry.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.timeEntry.deleteMany({ where: { id, organisationId } })).count;
  }

  /**
   * Serialises time entries of one employee on one day (the 24-hour limit),
   * without locking any other module's rows.
   */
  async lockEmployeeDay(db: TenantDb, organisationId: number, employeeId: string, workDate: string): Promise<void> {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`time:${String(organisationId)}:${employeeId}:${workDate}`}))`;
  }

  /** Minutes an employee logged on a day, across all projects (optionally without one entry). */
  async minutesOnDay(db: TenantDb, organisationId: number, employeeId: string, workDate: Date, excludeId?: string): Promise<number> {
    const r = await db.timeEntry.aggregate({
      where: { organisationId, employeeId, workDate, ...(excludeId ? { id: { not: excludeId } } : {}) },
      _sum: { minutes: true },
    });
    return r._sum.minutes ?? 0;
  }

  /**
   * Locks and returns the ids of a project's billable time that is not on a
   * live invoice, within the period. Run after locking the project row: a
   * concurrent invoice waits, then sees these entries as billed. Dates are
   * YYYY-MM-DD.
   */
  async lockUnbilled(db: TenantDb, organisationId: number, projectId: string, range: { from?: string | undefined; to?: string | undefined }): Promise<string[]> {
    const from = range.from ? Prisma.sql`AND te.work_date >= ${range.from}::date` : Prisma.empty;
    const to = range.to ? Prisma.sql`AND te.work_date <= ${range.to}::date` : Prisma.empty;
    const rows = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT te.id
        FROM time_entries te
        LEFT JOIN invoices i ON i.id = te.invoice_id
       WHERE te.organisation_id = ${organisationId} AND te.project_id = ${projectId}::uuid AND te.billable
         AND (te.invoice_id IS NULL OR i.status = 'void') ${from} ${to}
       ORDER BY te.work_date, te.id
         FOR UPDATE OF te`);
    return rows.map((r) => r.id);
  }

  byIds(db: TenantDb, organisationId: number, ids: readonly string[]): Promise<TimeEntry[]> {
    return db.timeEntry.findMany({ where: { organisationId, id: { in: [...ids] } }, orderBy: [{ workDate: 'asc' }, { id: 'asc' }] });
  }

  async markBilled(db: TenantDb, organisationId: number, ids: readonly string[], invoiceId: string, billedRate: string): Promise<number> {
    return (await db.timeEntry.updateMany({ where: { organisationId, id: { in: [...ids] } }, data: { invoiceId, billedRate, version: { increment: 1 } } })).count;
  }
}
