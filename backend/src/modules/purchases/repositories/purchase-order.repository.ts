import type { TenantDb } from '../../../database/prisma-client.js';
import type { Prisma, PurchaseOrder, PurchaseOrderLine, PurchaseOrderStatus } from '../../../generated/tenant/client.js';

export type PurchaseOrderFull = PurchaseOrder & {
  lines: PurchaseOrderLine[];
  vendor: { id: string; displayName: string };
  bills: { id: string; billNumber: string; status: string }[];
};

export interface PurchaseOrderFilter {
  status?: PurchaseOrderStatus | undefined;
  vendorId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

const PARTY = { select: { id: true, displayName: true } };
const FULL = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  vendor: PARTY,
  bills: { where: { status: { not: 'void' as const } }, select: { id: true, billNumber: true, status: true }, orderBy: { createdAt: 'asc' as const } },
};

type LineRow = Omit<Prisma.PurchaseOrderLineCreateManyInput, 'purchaseOrderId'>;

export class PurchaseOrderRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<PurchaseOrderFull | null> {
    return db.purchaseOrder.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    return (await db.$queryRaw<{ id: string }[]>`SELECT id FROM purchase_orders WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`).length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: PurchaseOrderFilter, skip: number, take: number) {
    const where: Prisma.PurchaseOrderWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.vendorId ? { vendorId: f.vendorId } : {}),
      ...(f.from || f.to ? { orderDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search ? { OR: [{ purchaseOrderNumber: { contains: f.search, mode: 'insensitive' } }, { reference: { contains: f.search, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      db.purchaseOrder.findMany({ where, include: { vendor: PARTY }, orderBy: [{ orderDate: 'desc' }, { id: 'desc' }], skip, take }),
      db.purchaseOrder.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.PurchaseOrderUncheckedCreateInput, 'lines'>, lines: LineRow[]): Promise<PurchaseOrderFull> {
    return db.purchaseOrder.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.PurchaseOrderUncheckedUpdateManyInput): Promise<number> {
    return (await db.purchaseOrder.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, purchaseOrderId: string, lines: LineRow[]): Promise<void> {
    await db.purchaseOrderLine.deleteMany({ where: { organisationId, purchaseOrderId } });
    await db.purchaseOrderLine.createMany({ data: lines.map((l) => ({ ...l, purchaseOrderId })) });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.purchaseOrder.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }
}
