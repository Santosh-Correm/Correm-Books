import type { TenantDb } from '../../../database/prisma-client.js';
import type { Prisma, TaxRate } from '../../../generated/tenant/client.js';

export class TaxRateRepository {
  list(db: TenantDb, organisationId: number, activeOnly: boolean): Promise<TaxRate[]> {
    return db.taxRate.findMany({ where: { organisationId, ...(activeOnly ? { isActive: true } : {}) }, orderBy: [{ kind: 'asc' }, { ratePercent: 'asc' }, { name: 'asc' }] });
  }

  find(db: TenantDb, organisationId: number, id: string): Promise<TaxRate | null> {
    return db.taxRate.findFirst({ where: { id, organisationId } });
  }

  findMany(db: TenantDb, organisationId: number, ids: string[]): Promise<TaxRate[]> {
    return db.taxRate.findMany({ where: { organisationId, id: { in: ids } } });
  }

  create(db: TenantDb, data: Prisma.TaxRateUncheckedCreateInput): Promise<TaxRate> {
    return db.taxRate.create({ data });
  }

  createMany(db: TenantDb, data: Prisma.TaxRateCreateManyInput[]) {
    return db.taxRate.createMany({ data, skipDuplicates: true });
  }

  async update(db: TenantDb, organisationId: number, id: string, data: Prisma.TaxRateUncheckedUpdateManyInput): Promise<number> {
    return (await db.taxRate.updateMany({ where: { id, organisationId }, data })).count;
  }

  async isUsed(db: TenantDb, organisationId: number, id: string): Promise<boolean> {
    // Sequential on purpose: inside a transaction all queries share one connection.
    if (await db.invoiceLine.findFirst({ where: { organisationId, taxRateId: id }, select: { id: true } })) return true;
    return (await db.billLine.findFirst({ where: { organisationId, taxRateId: id }, select: { id: true } })) !== null;
  }
}
