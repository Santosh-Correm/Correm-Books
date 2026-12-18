import type { TenantDb } from '../../../database/prisma-client.js';
import type { InventoryAdjustment, InventoryAdjustmentLine, InventoryAdjustmentMode, InventoryAdjustmentStatus, Prisma } from '../../../generated/tenant/client.js';

const ITEM = { select: { id: true, name: true, sku: true, unit: true } };
const WAREHOUSE = { select: { id: true, name: true } };
const ACCOUNT = { select: { id: true, name: true, code: true } };
const FULL = { lines: { orderBy: { lineNumber: 'asc' as const }, include: { item: ITEM } }, warehouse: WAREHOUSE, account: ACCOUNT };

export type AdjustmentFull = InventoryAdjustment & {
  lines: (InventoryAdjustmentLine & { item: { id: string; name: string; sku: string | null; unit: string | null } })[];
  warehouse: { id: string; name: string };
  account: { id: string; name: string; code: string | null };
};
export type AdjustmentRow = InventoryAdjustment & { warehouse: { id: string; name: string }; account: { id: string; name: string; code: string | null }; _count: { lines: number } };

export interface AdjustmentFilter {
  status?: InventoryAdjustmentStatus | undefined;
  mode?: InventoryAdjustmentMode | undefined;
  warehouseId?: string | undefined;
  itemId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
  search?: string | undefined;
}

type LineRow = Omit<Prisma.InventoryAdjustmentLineCreateManyInput, 'adjustmentId'>;

/** Persistence of inventory adjustments; every query is scoped by organisation. */
export class AdjustmentRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<AdjustmentFull | null> {
    return db.inventoryAdjustment.findFirst({ where: { id, organisationId }, include: FULL });
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    return (await db.$queryRaw<{ id: string }[]>`SELECT id FROM inventory_adjustments WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`).length === 1;
  }

  async list(db: TenantDb, organisationId: number, f: AdjustmentFilter, skip: number, take: number): Promise<{ rows: AdjustmentRow[]; total: number }> {
    const where: Prisma.InventoryAdjustmentWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.mode ? { mode: f.mode } : {}),
      ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}),
      ...(f.itemId ? { lines: { some: { itemId: f.itemId } } } : {}),
      ...(f.from || f.to ? { adjustmentDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.search
        ? { OR: [{ adjustmentNumber: { contains: f.search, mode: 'insensitive' } }, { reference: { contains: f.search, mode: 'insensitive' } }, { reason: { contains: f.search, mode: 'insensitive' } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      db.inventoryAdjustment.findMany({
        where,
        include: { warehouse: WAREHOUSE, account: ACCOUNT, _count: { select: { lines: true } } },
        orderBy: [{ adjustmentDate: 'desc' }, { id: 'desc' }],
        skip,
        take,
      }),
      db.inventoryAdjustment.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Omit<Prisma.InventoryAdjustmentUncheckedCreateInput, 'lines'>, lines: LineRow[]): Promise<AdjustmentFull> {
    return db.inventoryAdjustment.create({ data: { ...data, lines: { createMany: { data: lines } } }, include: FULL });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.InventoryAdjustmentUncheckedUpdateManyInput): Promise<number> {
    return (await db.inventoryAdjustment.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceLines(db: TenantDb, organisationId: number, adjustmentId: string, lines: LineRow[]): Promise<void> {
    await db.inventoryAdjustmentLine.deleteMany({ where: { organisationId, adjustmentId } });
    await db.inventoryAdjustmentLine.createMany({ data: lines.map((l) => ({ ...l, adjustmentId })) });
  }

  /** Deletes a draft (lines cascade); 0 when it is not a draft. */
  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.inventoryAdjustment.deleteMany({ where: { id, organisationId, status: 'draft' } })).count;
  }
}
