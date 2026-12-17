import type { TenantDb } from '../../../database/prisma-client.js';
import type { Account, AccountSubtype, AccountType, Prisma } from '../../../generated/tenant/client.js';

export interface AccountFilter {
  type?: AccountType | undefined;
  subtype?: AccountSubtype | undefined;
  isActive?: boolean | undefined;
  search?: string | undefined;
}

/** Database access for the chart of accounts. */
export class AccountRepository {
  list(db: TenantDb, organisationId: number, f: AccountFilter = {}): Promise<Account[]> {
    return db.account.findMany({
      where: {
        organisationId,
        ...(f.type ? { type: f.type } : {}),
        ...(f.subtype ? { subtype: f.subtype } : {}),
        ...(f.isActive === undefined ? {} : { isActive: f.isActive }),
        ...(f.search
          ? { OR: [{ name: { contains: f.search, mode: 'insensitive' } }, { code: { startsWith: f.search } }] }
          : {}),
      },
      orderBy: [{ code: 'asc' }, { name: 'asc' }],
    });
  }

  find(db: TenantDb, organisationId: number, id: string): Promise<Account | null> {
    return db.account.findFirst({ where: { id, organisationId } });
  }

  findMany(db: TenantDb, organisationId: number, ids: string[], systemKeys: string[]): Promise<Account[]> {
    return db.account.findMany({ where: { organisationId, OR: [{ id: { in: ids } }, { systemKey: { in: systemKeys } }] } });
  }

  bySystemKey(db: TenantDb, organisationId: number, systemKey: string): Promise<Account | null> {
    return db.account.findUnique({ where: { organisationId_systemKey: { organisationId, systemKey } } });
  }

  create(db: TenantDb, data: Prisma.AccountUncheckedCreateInput): Promise<Account> {
    return db.account.create({ data });
  }

  createMany(db: TenantDb, data: Prisma.AccountCreateManyInput[]): Promise<Prisma.BatchPayload> {
    return db.account.createMany({ data, skipDuplicates: true });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.AccountUncheckedUpdateManyInput): Promise<number> {
    const r = await db.account.updateMany({ where: { id, organisationId, version }, data: { ...data, version: { increment: 1 } } });
    return r.count;
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.account.deleteMany({ where: { id, organisationId } })).count;
  }

  async hasPostings(db: TenantDb, organisationId: number, accountId: string): Promise<boolean> {
    return (await db.journalLine.findFirst({ where: { organisationId, accountId }, select: { id: true } })) !== null;
  }

  async hasChildren(db: TenantDb, organisationId: number, accountId: string): Promise<boolean> {
    return (await db.account.findFirst({ where: { organisationId, parentId: accountId }, select: { id: true } })) !== null;
  }
}
