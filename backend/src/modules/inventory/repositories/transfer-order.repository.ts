import type { TenantDb } from '../../../database/prisma-client.js';
import type { Prisma, TransferOrder, TransferOrderLine, TransferOrderStatus } from '../../../generated/tenant/client.js';

const ITEM = { select: { id: true, name: true, sku: true, unit: true } };
const WAREHOUSE = { select: { id: true, name: true } };
const FULL = { lines: { orderBy: { lineNumber: 'asc' as const }, include: { item: ITEM } }, fromWarehouse: WAREHOUSE, toWarehouse: WAREHOUSE };

export type TransferOrderFull = TransferOrder & {
  lines: (TransferOrderLine & { item: { id: string; name: string; sku: string | null; unit: string | null } })[];
  fromWarehouse: { id: string; name: string };
  toWarehouse: { id: string; name: string };
};
export type TransferOrderRow = TransferOrder & { fromWarehouse: { id: string; name: string }; toWarehouse: { id: string; name: string }; _count: { lines: number } };

export interface TransferFilter {
  status?: TransferOrderStatus | undefined;
  warehouseId?: string | undefined;
  itemId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

type LineRow = Omit<Prisma.TransferOrderLineCreateManyInput, 'transferOrderId'>;

/** Persistence of transfer orders; every query is scoped by organisation. */
export class TransferOrderRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<TransferOrderFull | null> {
    return db.transferOrder.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    return (await db.$queryRaw<{ id: string }[]>`SELECT id FROM transfer_orders WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`).length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: TransferFilter, skip: number, take: number): Promise<{ rows: TransferOrderRow[]; total: number }> {
    const where: Prisma.TransferOrderWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.warehouseId ? { OR: [{ fromWarehouseId: f.warehouseId }, { toWarehouseId: f.warehouseId }] } : {}),
      ...(f.itemId ? { lines: { some: { itemId: f.itemId } } } : {}),
      ...(f.from || f.to ? { transferDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search ? { AND: [{ OR: [{ transferNumber: { contains: f.search, mode: 'insensitive' } }, { reason: { contains: f.search, mode: 'insensitive' } }] }] } : {}),
    };
    const [rows, total] = await Promise.all([
      db.transferOrder.findMany({
        where,
        include: { fromWarehouse: WAREHOUSE, toWarehouse: WAREHOUSE, _count: { select: { lines: true } } },
        orderBy: [{ transferDate: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      db.transferOrder.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.TransferOrderUncheckedCreateInput, 'lines'>, lines: LineRow[]): Promise<TransferOrderFull> {
    return db.transferOrder.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.TransferOrderUncheckedUpdateManyInput): Promise<number> {
    return (await db.transferOrder.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, transferOrderId: string, lines: LineRow[]): Promise<void> {
    await db.transferOrderLine.deleteMany({ where: { organisationId, transferOrderId } });
    await db.transferOrderLine.createMany({ data: lines.map((l) => ({ ...l, transferOrderId })) });
  }

  /** Deletes a draft (lines cascade); 0 when it is not a draft. */
  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.transferOrder.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }
}
