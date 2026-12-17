import type { TenantDb } from '../../../database/prisma-client.js';
import type { Prisma, VendorPayment, VendorPaymentAllocation } from '../../../generated/tenant/client.js';

export type VendorPaymentFull = VendorPayment & {
  allocations: (VendorPaymentAllocation & { bill: { id: string; billNumber: string } })[];
  vendor: { id: string; displayName: string };
};

const FULL = {
  allocations: { include: { bill: { select: { id: true, billNumber: true } } }, orderBy: { createdAt: 'asc' as const } },
  vendor: { select: { id: true, displayName: true } },
};

export class VendorPaymentRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<VendorPaymentFull | null> {
    return db.vendorPayment.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    const rows = await db.$queryRaw<{ id: string }[]>`SELECT id FROM vendor_payments WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  create(db: TenantDb, data: Prisma.VendorPaymentUncheckedCreateInput): Promise<VendorPayment> {
    return db.vendorPayment.create({ data });
  }

  async update(db: TenantDb, organisationId: number, id: string, data: Prisma.VendorPaymentUncheckedUpdateManyInput): Promise<void> {
    await db.vendorPayment.updateMany({ where: { id, organisationId }, data: { ...data, version: { increment: 1 } } });
  }

  async addAllocation(db: TenantDb, organisationId: number, paymentId: string, billId: string, amount: string): Promise<void> {
    await db.vendorPaymentAllocation.upsert({
      where: { paymentId_billId: { paymentId, billId } },
      create: { organisationId, paymentId, billId, amount },
      update: { amount: { increment: amount } },
    });
  }

  async deleteAllocations(db: TenantDb, organisationId: number, paymentId: string): Promise<void> {
    await db.vendorPaymentAllocation.deleteMany({ where: { organisationId, paymentId } });
  }

  async list(db: TenantDb, organisationId: number, f: { vendorId?: string | undefined; from?: Date | undefined; to?: Date | undefined; status?: 'recorded' | 'void' | undefined }, skip: number, take: number) {
    const where: Prisma.VendorPaymentWhereInput = {
      organisationId,
      ...(f.vendorId ? { vendorId: f.vendorId } : {}),
      ...(f.status ? { status: f.status } : {}),
      ...(f.from || f.to ? { paymentDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      db.vendorPayment.findMany({ where, include: FULL, orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }], skip, take }),
      db.vendorPayment.count({ where }),
    ]);
    return { rows, total };
  }
}
