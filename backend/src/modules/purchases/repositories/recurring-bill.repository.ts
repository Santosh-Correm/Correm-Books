import type { TenantDb } from '../../../database/prisma-client.js';
import type { BillStatus, Prisma, RecurringBill, RecurringBillLine, RecurringBillRun, RecurringProfileStatus } from '../../../generated/tenant/client.js';

export type RecurringBillFull = RecurringBill & { lines: RecurringBillLine[]; vendor: { id: string; displayName: string } };
export type RecurringBillSummary = RecurringBill & { vendor: { id: string; displayName: string } };
export type RecurringBillRunWithBill = RecurringBillRun & { bill: { id: string; billNumber: string; billDate: Date; status: BillStatus; total: Prisma.Decimal } | null };

export interface RecurringBillFilter {
  status?: RecurringProfileStatus | undefined;
  vendorId?: string | undefined;
  search?: string | undefined;
}

const VENDOR = { select: { id: true, displayName: true } };
const FULL = { lines: { orderBy: { lineNumber: 'asc' as const } }, vendor: VENDOR };

export class RecurringBillRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<RecurringBillFull | null> {
    return db.recurringBill.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the profile row: generation, edits and stop/resume of one profile serialise on it. */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM recurring_bills WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: RecurringBillFilter, skip: number, take: number): Promise<{ rows: RecurringBillSummary[]; total: number }> {
    const where: Prisma.RecurringBillWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.vendorId ? { vendorId: f.vendorId } : {}),
      ...(f.search ? { OR: [{ profileName: { contains: f.search, mode: 'insensitive' } }, { profileNumber: { contains: f.search, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      db.recurringBill.findMany({ where, include: { vendor: VENDOR }, orderBy: [{ profileName: 'asc' }, { id: 'asc' }], skip, take }),
      db.recurringBill.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.RecurringBillUncheckedCreateInput, 'lines' | 'runs'>, lines: Omit<Prisma.RecurringBillLineCreateManyInput, 'recurringBillId'>[]): Promise<RecurringBillFull> {
    return db.recurringBill.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  /** Optimistic update: changes nothing (returns 0) when the version is stale. */
  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.RecurringBillUncheckedUpdateManyInput): Promise<number> {
    return (await db.recurringBill.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, recurringBillId: string, lines: Omit<Prisma.RecurringBillLineCreateManyInput, 'recurringBillId'>[]): Promise<void> {
    await db.recurringBillLine.deleteMany({ where: { organisationId, recurringBillId } });
    await db.recurringBillLine.createMany({ data: lines.map((l) => ({ ...l, recurringBillId })) });
  }

  /** Deletes the profile with its lines and run records; the bills it made are kept. */
  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.recurringBill.deleteMany({ where: { id, organisationId } })).count;
  }

  /** Most recent runs first, with the bill each made (null if that draft was deleted). */
  async runs(db: TenantDb, organisationId: number, recurringBillId: string, take: number): Promise<{ rows: RecurringBillRunWithBill[]; total: number }> {
    const where = { organisationId, recurringBillId };
    const [rows, total] = await Promise.all([
      db.recurringBillRun.findMany({
        where,
        include: { bill: { select: { id: true, billNumber: true, billDate: true, status: true, total: true } } },
        orderBy: [{ occurrenceDate: 'desc' }],
        take,
      }),
      db.recurringBillRun.count({ where }),
    ]);
    return { rows, total };
  }

  findRun(db: TenantDb, organisationId: number, recurringBillId: string, occurrenceDate: Date): Promise<RecurringBillRun | null> {
    return db.recurringBillRun.findFirst({ where: { organisationId, recurringBillId, occurrenceDate } });
  }

  createRun(db: TenantDb, data: Prisma.RecurringBillRunUncheckedCreateInput): Promise<RecurringBillRun> {
    return db.recurringBillRun.create({ data });
  }

  async setRunBill(db: TenantDb, organisationId: number, runId: string, billId: string): Promise<void> {
    await db.recurringBillRun.updateMany({ where: { id: runId, organisationId }, data: { billId } });
  }

  /** Active profiles with a bill due on or before `today`, oldest due first. */
  async dueIds(db: TenantDb, organisationId: number, today: Date): Promise<string[]> {
    const rows = await db.recurringBill.findMany({
      where: { organisationId, status: 'active', nextRunDate: { lte: today } },
      select: { id: true },
      orderBy: [{ nextRunDate: 'asc' }, { id: 'asc' }],
    });
    return rows.map((r) => r.id);
  }

  /** Records why the last attempt to create a bill failed (not version-guarded: it is the generator's note, not an edit). */
  async recordError(db: TenantDb, organisationId: number, id: string, message: string): Promise<number> {
    return (await db.recurringBill.updateMany({ where: { id, organisationId }, data: { lastError: message, lastErrorAt: new Date(), version: { increment: 1 } } })).count;
  }
}
