import type { TenantDb } from '../../../database/prisma-client.js';
import type { VendorCredit, VendorCreditApplication, VendorCreditLine, VendorCreditRefund, VendorCreditStatus, Prisma } from '../../../generated/tenant/client.js';

export type VendorCreditFull = VendorCredit & {
  lines: VendorCreditLine[];
  vendor: { id: string; displayName: string };
  bill: { id: string; billNumber: string } | null;
  applications: (VendorCreditApplication & { bill: { id: string; billNumber: string } })[];
  refunds: VendorCreditRefund[];
};

export interface VendorCreditFilter {
  status?: VendorCreditStatus | undefined;
  vendorId?: string | undefined;
  billId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

const FULL = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  vendor: { select: { id: true, displayName: true } },
  bill: { select: { id: true, billNumber: true } },
  applications: { include: { bill: { select: { id: true, billNumber: true } } }, orderBy: { createdAt: 'asc' as const } },
  refunds: { orderBy: { createdAt: 'asc' as const } },
};

export class VendorCreditRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<VendorCreditFull | null> {
    return db.vendorCredit.findFirst({ where: { id, organisationId }, include: FULL });
  }

  /** Locks the vendor credit row until the transaction ends (applications, refunds and voids serialise on it). */
  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM vendor_credits WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: VendorCreditFilter, skip: number, take: number) {
    const where: Prisma.VendorCreditWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.vendorId ? { vendorId: f.vendorId } : {}),
      ...(f.billId ? { billId: f.billId } : {}),
      ...(f.from || f.to ? { vendorCreditDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search ? { vendorCreditNumber: { contains: f.search, mode: 'insensitive' } } : {}),
    };
    const rows = await db.vendorCredit.findMany({ where, include: { vendor: { select: { id: true, displayName: true } } }, orderBy: [{ vendorCreditDate: 'desc' }, { id: 'desc' }], skip, take });
    const total = await db.vendorCredit.count({ where });
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.VendorCreditUncheckedCreateInput, 'lines'>, lines: Omit<Prisma.VendorCreditLineCreateManyInput, 'vendorCreditId'>[]): Promise<VendorCreditFull> {
    return db.vendorCredit.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  /** Optimistic update: changes nothing (returns 0) when the version is stale. */
  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.VendorCreditUncheckedUpdateManyInput): Promise<number> {
    return (await db.vendorCredit.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, vendorCreditId: string, lines: Omit<Prisma.VendorCreditLineCreateManyInput, 'vendorCreditId'>[]): Promise<void> {
    await db.vendorCreditLine.deleteMany({ where: { organisationId, vendorCreditId } });
    await db.vendorCreditLine.createMany({ data: lines.map((l) => ({ ...l, vendorCreditId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.vendorCredit.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }

  addApplication(db: TenantDb, data: Prisma.VendorCreditApplicationUncheckedCreateInput): Promise<VendorCreditApplication> {
    return db.vendorCreditApplication.create({ data });
  }

  async deleteApplication(db: TenantDb, organisationId: number, id: string): Promise<void> {
    await db.vendorCreditApplication.deleteMany({ where: { id, organisationId } });
  }

  createRefund(db: TenantDb, data: Prisma.VendorCreditRefundUncheckedCreateInput): Promise<VendorCreditRefund> {
    return db.vendorCreditRefund.create({ data });
  }

  async updateRefund(db: TenantDb, organisationId: number, id: string, data: Prisma.VendorCreditRefundUncheckedUpdateManyInput): Promise<void> {
    await db.vendorCreditRefund.updateMany({ where: { id, organisationId }, data });
  }
}
