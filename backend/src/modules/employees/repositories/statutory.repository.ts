import type { TenantDb } from '../../../database/prisma-client.js';
import type { PayrollStatutorySettings, Prisma, ProfessionalTaxSlab } from '../../../generated/tenant/client.js';

export type StatutorySettingsData = Omit<Prisma.PayrollStatutorySettingsUncheckedCreateInput, 'organisationId' | 'version' | 'createdAt' | 'updatedAt'>;
export type SlabRow = Omit<Prisma.ProfessionalTaxSlabCreateManyInput, 'organisationId' | 'id' | 'createdAt'>;

/** Database access for the organisation's statutory payroll settings and professional tax slabs (Module 11). */
export class StatutoryRepository {
  find(db: TenantDb, organisationId: number): Promise<PayrollStatutorySettings | null> {
    return db.payrollStatutorySettings.findUnique({ where: { organisationId } });
  }

  /** Locks the settings row (if any) until the transaction ends. */
  async lock(db: TenantDb, organisationId: number): Promise<void> {
    await db.$queryRaw`SELECT organisation_id FROM payroll_statutory_settings WHERE organisation_id = ${organisationId} FOR UPDATE`;
  }

  /** Serialises the first save of an organisation's settings (when there is no row to lock yet). */
  async lockOrganisation(db: TenantDb, organisationId: number): Promise<void> {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payroll-statutory:${String(organisationId)}`}))`;
  }

  slabs(db: TenantDb, organisationId: number): Promise<ProfessionalTaxSlab[]> {
    return db.professionalTaxSlab.findMany({ where: { organisationId }, orderBy: [{ stateCode: 'asc' }, { position: 'asc' }] });
  }

  /** First save: inserts the row (version 1). Returns false when a row already exists. */
  async insert(db: TenantDb, organisationId: number, data: StatutorySettingsData): Promise<boolean> {
    const r = await db.payrollStatutorySettings.createMany({ data: [{ ...data, organisationId }], skipDuplicates: true });
    return r.count === 1;
  }

  async update(db: TenantDb, organisationId: number, version: number, data: StatutorySettingsData): Promise<number> {
    return (await db.payrollStatutorySettings.updateMany({ where: { organisationId, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  async replaceSlabs(db: TenantDb, organisationId: number, slabs: SlabRow[]): Promise<void> {
    await db.professionalTaxSlab.deleteMany({ where: { organisationId } });
    if (slabs.length > 0) await db.professionalTaxSlab.createMany({ data: slabs.map((s) => ({ ...s, organisationId })) });
  }
}
