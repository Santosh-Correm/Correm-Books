import type { TenantDb } from '../../../database/prisma-client.js';
import type { NumberSeries, OrgSettings, PaymentTerm, Prisma, UserPreference } from '../../../generated/tenant/client.js';
import { DEFAULT_NUMBER_SERIES, DEFAULT_PAYMENT_TERMS, DOCUMENT_TYPES, type DocumentType } from '../constants/settings.constants.js';
import { nameKey } from '../../../common/utils/db-values.js';

/** Database access of the Settings module (its own tables only). */
export class SettingsRepository {
  find(db: TenantDb, organisationId: number): Promise<OrgSettings | null> {
    return db.orgSettings.findUnique({ where: { organisationId } });
  }

  /** Version-guarded update; returns the number of rows changed (0 or 1). */
  async update(db: TenantDb, organisationId: number, version: number, data: Prisma.OrgSettingsUncheckedUpdateInput): Promise<number> {
    const r = await db.orgSettings.updateMany({ where: { organisationId, version }, data: { ...data, version: { increment: 1 } } });
    return r.count;
  }

  /** Creates the defaults of a new organisation; safe to run again (nothing is overwritten). */
  async seedDefaults(db: TenantDb, organisationId: number, legalName: string): Promise<void> {
    await db.paymentTerm.createMany({
      data: DEFAULT_PAYMENT_TERMS.map((t) => ({ organisationId, name: t.name, nameKey: nameKey(t.name), days: t.days })),
      skipDuplicates: true,
    });
    const dueOnReceipt = await db.paymentTerm.findUnique({ where: { organisationId_nameKey: { organisationId, nameKey: 'due on receipt' } } });
    await db.orgSettings.createMany({
      data: [{ organisationId, legalName, defaultPaymentTermId: dueOnReceipt?.id ?? null }],
      skipDuplicates: true,
    });
    await db.numberSeries.createMany({
      data: DOCUMENT_TYPES.map((documentType) => ({ organisationId, documentType, ...DEFAULT_NUMBER_SERIES[documentType] })),
      skipDuplicates: true,
    });
  }

  listSeries(db: TenantDb, organisationId: number): Promise<NumberSeries[]> {
    return db.numberSeries.findMany({ where: { organisationId }, orderBy: { documentType: 'asc' } });
  }

  async updateSeries(db: TenantDb, organisationId: number, documentType: DocumentType, data: { prefix?: string; nextNumber?: number; padding?: number }) {
    const r = await db.numberSeries.updateMany({ where: { organisationId, documentType }, data });
    return r.count;
  }

  /**
   * Takes the next number of a series. The UPDATE row-locks the counter until
   * the caller's transaction ends, so concurrent documents get distinct,
   * consecutive numbers and a rolled-back document leaves no gap.
   */
  async takeNext(db: TenantDb, organisationId: number, documentType: DocumentType): Promise<{ prefix: string; number: number; padding: number } | null> {
    const rows = await db.$queryRaw<{ prefix: string; taken: number; padding: number }[]>`
      UPDATE number_series SET next_number = next_number + 1, updated_at = now()
       WHERE organisation_id = ${organisationId} AND document_type = ${documentType}
       RETURNING prefix, next_number - 1 AS taken, padding`;
    const row = rows[0];
    return row ? { prefix: row.prefix, number: row.taken, padding: row.padding } : null;
  }

  listTerms(db: TenantDb, organisationId: number): Promise<PaymentTerm[]> {
    return db.paymentTerm.findMany({ where: { organisationId }, orderBy: [{ days: 'asc' }, { name: 'asc' }] });
  }

  findTerm(db: TenantDb, organisationId: number, id: string): Promise<PaymentTerm | null> {
    return db.paymentTerm.findFirst({ where: { id, organisationId } });
  }

  createTerm(db: TenantDb, organisationId: number, name: string, days: number): Promise<PaymentTerm> {
    return db.paymentTerm.create({ data: { organisationId, name: name.trim(), nameKey: nameKey(name), days } });
  }

  async updateTerm(db: TenantDb, organisationId: number, id: string, name: string, days: number): Promise<number> {
    const r = await db.paymentTerm.updateMany({ where: { id, organisationId }, data: { name: name.trim(), nameKey: nameKey(name), days } });
    return r.count;
  }

  async deleteTerm(db: TenantDb, organisationId: number, id: string): Promise<number> {
    const r = await db.paymentTerm.deleteMany({ where: { id, organisationId } });
    return r.count;
  }

  findPreferences(db: TenantDb, organisationId: number, userId: number): Promise<UserPreference | null> {
    return db.userPreference.findUnique({ where: { organisationId_userId: { organisationId, userId } } });
  }

  upsertPreferences(db: TenantDb, organisationId: number, userId: number, theme: string, preferences: Prisma.InputJsonObject): Promise<UserPreference> {
    return db.userPreference.upsert({
      where: { organisationId_userId: { organisationId, userId } },
      create: { organisationId, userId, theme, preferences },
      update: { theme, preferences },
    });
  }
}
