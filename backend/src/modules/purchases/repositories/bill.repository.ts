import type { TenantDb } from '../../../database/prisma-client.js';
import type { Bill, BillLine, BillStatus, Prisma } from '../../../generated/tenant/client.js';

/** The recurring bill profile a bill was made from, if any (read only, for its page). */
export interface BillOrigins {
  recurringRuns?: { recurringBill: { id: string; profileNumber: string; profileName: string } }[];
}

export type BillFull = Bill & { lines: BillLine[]; vendor: { id: string; displayName: string } } & BillOrigins;

export interface BillFilter {
  status?: BillStatus | undefined;
  vendorId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
  overdueOn?: Date | undefined;
}

const FULL = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  vendor: { select: { id: true, displayName: true } },
  recurringRuns: { select: { recurringBill: { select: { id: true, profileNumber: true, profileName: true } } } },
};

export class BillRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<BillFull | null> {
    return db.bill.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM bills WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: BillFilter, sort: { field: 'billDate' | 'dueDate' | 'billNumber' | 'total'; direction: 'asc' | 'desc' }, skip: number, take: number) {
    const where: Prisma.BillWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.vendorId ? { vendorId: f.vendorId } : {}),
      ...(f.from || f.to ? { billDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.overdueOn ? { dueDate: { lt: f.overdueOn }, balanceDue: { gt: 0 }, status: { in: ['open', 'partially_paid'] } } : {}),
      ...(f.search ? { OR: [{ billNumber: { contains: f.search, mode: 'insensitive' } }, { orderNumber: { contains: f.search, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      db.bill.findMany({ where, include: { vendor: { select: { id: true, displayName: true } } }, orderBy: [{ [sort.field]: sort.direction }, { id: 'desc' }], skip, take }),
      db.bill.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.BillUncheckedCreateInput, 'lines'>, lines: Omit<Prisma.BillLineCreateManyInput, 'billId'>[]): Promise<BillFull> {
    return db.bill.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.BillUncheckedUpdateManyInput): Promise<number> {
    return (await db.bill.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, billId: string, lines: Omit<Prisma.BillLineCreateManyInput, 'billId'>[]): Promise<void> {
    await db.billLine.deleteMany({ where: { organisationId, billId } });
    await db.billLine.createMany({ data: lines.map((l) => ({ ...l, billId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.bill.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }
}
