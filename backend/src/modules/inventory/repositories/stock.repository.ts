import type { TenantDb } from '../../../database/prisma-client.js';
import type { Prisma, StockMovement, StockMovementSource } from '../../../generated/tenant/client.js';

export type MovementRow = StockMovement;

export interface MovementFilter {
  itemId?: string | undefined;
  warehouseId?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

/**
 * Persistence of the stock movement ledger. Every query is scoped by
 * organisation. Rows are written only by the stock service, inside the
 * transaction that holds the item locks.
 */
export class StockRepository {
  /**
   * Locks the items' rows until the transaction ends, in id order (so two
   * changes touching the same items never deadlock). Every change of an
   * item's movements holds this lock: replays never interleave.
   */
  async lockItems(db: TenantDb, organisationId: number, itemIds: readonly string[]): Promise<void> {
    if (itemIds.length === 0) return;
    const ids = [...new Set(itemIds)].sort();
    await db.$queryRaw`SELECT id FROM items WHERE organisation_id = ${organisationId} AND id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
  }

  /** All movements of one item (any order; the replay sorts). */
  ofItem(db: TenantDb, organisationId: number, itemId: string): Promise<MovementRow[]> {
    return db.stockMovement.findMany({ where: { organisationId, itemId } });
  }

  ofSource(db: TenantDb, organisationId: number, sourceType: StockMovementSource, sourceId: string): Promise<MovementRow[]> {
    return db.stockMovement.findMany({ where: { organisationId, sourceType, sourceId }, orderBy: [{ itemId: 'asc' }, { id: 'asc' }] });
  }

  ofSources(db: TenantDb, organisationId: number, sourceTypes: StockMovementSource[], sourceIds: string[]): Promise<MovementRow[]> {
    if (sourceIds.length === 0) return Promise.resolve([]);
    return db.stockMovement.findMany({ where: { organisationId, sourceType: { in: sourceTypes }, sourceId: { in: sourceIds } } });
  }

  async insert(db: TenantDb, rows: Prisma.StockMovementCreateManyInput[]): Promise<void> {
    if (rows.length > 0) await db.stockMovement.createMany({ data: rows });
  }

  async deleteOfSource(db: TenantDb, organisationId: number, sourceTypes: StockMovementSource[], sourceId: string): Promise<number> {
    return (await db.stockMovement.deleteMany({ where: { organisationId, sourceType: { in: sourceTypes }, sourceId } })).count;
  }

  /** Writes the values found by the FIFO replay (one statement for all changed rows). */
  async updateValues(db: TenantDb, organisationId: number, changes: readonly { id: string; value: string }[]): Promise<void> {
    if (changes.length === 0) return;
    const ids = changes.map((c) => c.id);
    const values = changes.map((c) => c.value);
    await db.$executeRaw`
      UPDATE stock_movements AS m SET value = u.value
      FROM unnest(${ids}::uuid[], ${values}::numeric[]) AS u(id, value)
      WHERE m.id = u.id AND m.organisation_id = ${organisationId}`;
  }

  async itemHasMovements(db: TenantDb, organisationId: number, itemId: string): Promise<boolean> {
    return (await db.stockMovement.findFirst({ where: { organisationId, itemId }, select: { id: true } })) !== null;
  }

  async warehouseHasMovements(db: TenantDb, organisationId: number, warehouseId: string): Promise<boolean> {
    return (await db.stockMovement.findFirst({ where: { organisationId, warehouseId }, select: { id: true } })) !== null;
  }

  /** Quantity and value on hand per item and warehouse (movements dated on or before `asOf`, or all). */
  async balances(db: TenantDb, organisationId: number, opts: { itemIds?: string[] | undefined; warehouseId?: string | undefined; asOf?: Date | undefined } = {}) {
    const rows = await db.stockMovement.groupBy({
      by: ['itemId', 'warehouseId'],
      where: {
        organisationId,
        ...(opts.itemIds ? { itemId: { in: opts.itemIds } } : {}),
        ...(opts.warehouseId ? { warehouseId: opts.warehouseId } : {}),
        ...(opts.asOf ? { movementDate: { lte: opts.asOf } } : {}),
      },
      _sum: { quantity: true, value: true },
    });
    return rows.map((r) => ({ itemId: r.itemId, warehouseId: r.warehouseId, quantity: r._sum.quantity, value: r._sum.value }));
  }

  async page(db: TenantDb, organisationId: number, f: MovementFilter, skip: number, take: number): Promise<{ rows: (MovementRow & { warehouse: { id: string; name: string } })[]; total: number }> {
    const where: Prisma.StockMovementWhereInput = {
      organisationId,
      ...(f.itemId ? { itemId: f.itemId } : {}),
      ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}),
      ...(f.from || f.to ? { movementDate: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
    };
    const [rows, total] = await Promise.all([
      db.stockMovement.findMany({ where, include: { warehouse: { select: { id: true, name: true } } }, orderBy: [{ movementDate: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }], skip, take }),
      db.stockMovement.count({ where }),
    ]);
    return { rows, total };
  }

  /** Movements in a period (for the movement summary), with their item ids. */
  inPeriod(db: TenantDb, organisationId: number, f: { from: Date; to: Date; warehouseId?: string | undefined }): Promise<MovementRow[]> {
    return db.stockMovement.findMany({ where: { organisationId, movementDate: { gte: f.from, lte: f.to }, ...(f.warehouseId ? { warehouseId: f.warehouseId } : {}) } });
  }
}
