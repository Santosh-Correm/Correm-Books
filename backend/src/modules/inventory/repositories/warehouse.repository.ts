import type { TenantDb } from '../../../database/prisma-client.js';
import type { Prisma, RecordStatus, Warehouse } from '../../../generated/tenant/client.js';

export interface WarehouseFilter {
  status?: RecordStatus | undefined;
  search?: string | undefined;
}

/** Persistence of warehouses (stock locations); every query is scoped by organisation. */
export class WarehouseRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<Warehouse | null> {
    return db.warehouse.findFirst({ where: { id, organisationId } });
  }

  findMany(db: TenantDb, organisationId: number, ids: string[]): Promise<Warehouse[]> {
    return db.warehouse.findMany({ where: { organisationId, id: { in: ids } } });
  }

  all(db: TenantDb, organisationId: number, f: WarehouseFilter = {}): Promise<Warehouse[]> {
    return db.warehouse.findMany({
      where: {
        organisationId,
        ...(f.status ? { status: f.status } : {}),
        ...(f.search ? { OR: [{ name: { contains: f.search, mode: 'insensitive' } }, { code: { startsWith: f.search, mode: 'insensitive' } }, { city: { contains: f.search, mode: 'insensitive' } }] } : {}),
      },
      orderBy: [{ isPrimary: 'desc' }, { nameKey: 'asc' }],
    });
  }

  count(db: TenantDb, organisationId: number): Promise<number> {
    return db.warehouse.count({ where: { organisationId } });
  }

  primary(db: TenantDb, organisationId: number): Promise<Warehouse | null> {
    return db.warehouse.findFirst({ where: { organisationId, isPrimary: true, status: 'active' } });
  }

  /** Serialises everything that decides which warehouse is primary (transaction-scoped advisory lock). */
  async lockPrimary(db: TenantDb, organisationId: number): Promise<void> {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`warehouse-primary:${String(organisationId)}`}))`;
  }

  async lock(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    return (await db.$queryRaw<{ id: string }[]>`SELECT id FROM warehouses WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`).length === 1;
  }

  create(db: TenantDb, data: Prisma.WarehouseUncheckedCreateInput): Promise<Warehouse> {
    return db.warehouse.create({ data });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.WarehouseUncheckedUpdateManyInput): Promise<number> {
    return (await db.warehouse.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async clearPrimary(db: TenantDb, organisationId: number, exceptId: string): Promise<void> {
    await db.warehouse.updateMany({ where: { organisationId, isPrimary: true, id: { not: exceptId } }, data: { isPrimary: false, version: { increment: 1 } } });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.warehouse.deleteMany({ where: { id, organisationId } })).count;
  }

  /** True when any document, adjustment, transfer or movement refers to the warehouse. */
  async isUsed(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    // Sequential on purpose: inside a transaction all queries share one connection.
    const checks = [
      () => db.stockMovement.findFirst({ where: { organisationId, warehouseId: id }, select: { id: true } }),
      () => db.inventoryAdjustment.findFirst({ where: { organisationId, warehouseId: id }, select: { id: true } }),
      () => db.transferOrder.findFirst({ where: { organisationId, OR: [{ fromWarehouseId: id }, { toWarehouseId: id }] }, select: { id: true } }),
      () => db.invoice.findFirst({ where: { organisationId, warehouseId: id }, select: { id: true } }),
      () => db.bill.findFirst({ where: { organisationId, warehouseId: id }, select: { id: true } }),
      () => db.creditNote.findFirst({ where: { organisationId, warehouseId: id }, select: { id: true } }),
      () => db.vendorCredit.findFirst({ where: { organisationId, warehouseId: id }, select: { id: true } }),
    ];
    for (const check of checks) if (await check()) return true;
    return false;
  }
}
