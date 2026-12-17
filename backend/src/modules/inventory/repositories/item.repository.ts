import type { TenantDb } from '../../../database/prisma-client.js';
import type { Item, ItemType, Prisma, RecordStatus } from '../../../generated/tenant/client.js';

export interface ItemFilter {
  status?: RecordStatus | undefined;
  itemType?: ItemType | undefined;
  search?: string | undefined;
  sellable?: boolean | undefined;
  purchasable?: boolean | undefined;
}

export class ItemRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<Item | null> {
    return db.item.findFirst({ where: { id, organisationId } });
  }

  findMany(db: TenantDb, organisationId: number, ids: string[]): Promise<Item[]> {
    return db.item.findMany({ where: { organisationId, id: { in: ids } } });
  }

  async list(db: TenantDb, organisationId: number, f: ItemFilter, sort: { field: 'name' | 'createdAt'; direction: 'asc' | 'desc' }, skip: number, take: number) {
    const where: Prisma.ItemWhereInput = {
      organisationId,
      ...(f.status ? { status: f.status } : {}),
      ...(f.itemType ? { itemType: f.itemType } : {}),
      ...(f.sellable === undefined ? {} : { sellable: f.sellable }),
      ...(f.purchasable === undefined ? {} : { purchasable: f.purchasable }),
      ...(f.search
        ? { OR: [{ name: { contains: f.search, mode: 'insensitive' } }, { sku: { startsWith: f.search, mode: 'insensitive' } }, { hsnSac: { startsWith: f.search } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      db.item.findMany({ where, orderBy: [{ [sort.field]: sort.direction }, { id: 'asc' }], skip, take }),
      db.item.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Prisma.ItemUncheckedCreateInput): Promise<Item> {
    return db.item.create({ data });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.ItemUncheckedUpdateManyInput): Promise<number> {
    return (await db.item.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.item.deleteMany({ where: { id, organisationId } })).count;
  }

  async isUsed(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    // Sequential on purpose: inside a transaction all queries share one connection.
    if (await db.invoiceLine.findFirst({ where: { organisationId, itemId: id }, select: { id: true } })) return true;
    return (await db.billLine.findFirst({ where: { organisationId, itemId: id }, select: { id: true } })) !== null;
  }
}
