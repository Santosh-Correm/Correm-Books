import { businessRule, conflict, notFound } from '../../../common/errors/app-error.js';
import { dec } from '../../../common/money/money.js';
import type { ServiceContext } from '../../../common/http/context.js';
import { nameKey, plain } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import type { TaxKind, TaxRate } from '../../../generated/tenant/client.js';
import { auditService } from '../../security/index.js';
import { DEFAULT_TAX_RATES } from '../constants/tax-rates.js';
import { TaxRateRepository } from '../repositories/tax-rate.repository.js';

/** Tax rate master (Module 8). */
export class TaxRateService {
  constructor(private readonly repo = new TaxRateRepository()) {}

  async seedDefaults(db: TenantDb, organisationId: number): Promise<void> {
    await this.repo.createMany(
      db,
      DEFAULT_TAX_RATES.map((t) => ({ organisationId, name: t.name, nameKey: nameKey(t.name), kind: t.kind, ratePercent: t.ratePercent })),
    );
  }

  list(ctx: ServiceContext, activeOnly: boolean): Promise<TaxRate[]> {
    return this.repo.list(ctx.db, ctx.organisationId, activeOnly);
  }

  async get(db: TenantDb, organisationId: number, id: string): Promise<TaxRate> {
    const t = await this.repo.find(db, organisationId, id);
    if (!t) throw notFound('Tax rate');
    return t;
  }

  /** Active tax rates by id, for documents; throws when one is unknown or inactive. */
  async resolveForDocument(db: TenantDb, organisationId: number, ids: string[]): Promise<Map<string, TaxRate>> {
    const unique = [...new Set(ids)];
    const found = await this.repo.findMany(db, organisationId, unique);
    const map = new Map(found.map((t) => [t.id, t]));
    for (const id of unique) {
      const t = map.get(id);
      if (!t) throw businessRule('tax_rate_unknown', 'A tax rate on this document does not exist.');
      if (!t.isActive) throw businessRule('tax_rate_inactive', `Tax rate "${t.name}" is inactive.`);
    }
    return map;
  }

  async create(ctx: ServiceContext, input: { name: string; kind: TaxKind; ratePercent: string }): Promise<TaxRate> {
    if (input.kind !== 'gst' && !dec(input.ratePercent).isZero()) throw businessRule('rate_not_allowed', 'Only GST rates carry a percentage.');
    return inTransaction(ctx.db, async (tx) => {
      const rate = await this.repo.create(tx, { organisationId: ctx.organisationId, name: input.name.trim(), nameKey: nameKey(input.name), kind: input.kind, ratePercent: input.ratePercent });
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'tax_rate.created', entityType: 'tax_rate', entityId: rate.id, metadata: { name: rate.name, kind: rate.kind, ratePercent: plain(rate.ratePercent) } });
      return rate;
    });
  }

  /**
   * Renames or (de)activates a rate. The percentage of a rate already used on
   * documents cannot change: issued documents keep their tax.
   */
  async update(ctx: ServiceContext, id: string, input: { name?: string | undefined; isActive?: boolean | undefined; ratePercent?: string | undefined }): Promise<TaxRate> {
    return inTransaction(ctx.db, async (tx) => {
      const before = await this.get(tx, ctx.organisationId, id);
      if (input.ratePercent !== undefined && !dec(input.ratePercent).equals(dec(before.ratePercent.toString()))) {
        if (before.kind !== 'gst') throw businessRule('rate_not_allowed', 'Only GST rates carry a percentage.');
        if (await this.repo.isUsed(tx, ctx.organisationId, id)) throw conflict('This rate is used on documents; create a new rate instead of changing its percentage.');
      }
      await this.repo.update(tx, ctx.organisationId, id, {
        ...(input.name !== undefined ? { name: input.name.trim(), nameKey: nameKey(input.name) } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.ratePercent !== undefined ? { ratePercent: input.ratePercent } : {}),
      });
      const after = await this.get(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'tax_rate.updated',
        entityType: 'tax_rate',
        entityId: id,
        changes: { name: { from: before.name, to: after.name }, isActive: { from: before.isActive, to: after.isActive }, ratePercent: { from: plain(before.ratePercent), to: plain(after.ratePercent) } },
      });
      return after;
    });
  }
}

export const taxRateService = new TaxRateService();
