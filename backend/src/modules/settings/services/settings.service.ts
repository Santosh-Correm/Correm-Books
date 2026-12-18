import { businessRule, notFound, serviceUnavailable, conflict } from '../../../common/errors/app-error.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { fromDbDateOrNull, toDbDate } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import type { OrgSettings, PaymentTerm, UserPreference } from '../../../generated/tenant/client.js';
import { gstinProblem, GSTIN_MESSAGES, panOfGstin, stateCodeOfGstin } from '../../gst/domain/gst-identifiers.js';
import { auditService, diffFields } from '../../security/index.js';
import { DEFAULT_NUMBER_SERIES, type DocumentType } from '../constants/settings.constants.js';
import { SettingsEvents } from '../events/settings.events.js';
import { SettingsRepository } from '../repositories/settings.repository.js';
import type { SettingsUpdateInput } from '../validators/settings.schema.js';

const AUDITED_FIELDS = [
  'legalName', 'tradeName', 'gstRegistered', 'compositionScheme', 'gstin', 'pan', 'stateCode', 'addressLine1', 'addressLine2', 'city',
  'postalCode', 'country', 'email', 'phone', 'website', 'fiscalYearStartMonth', 'dateFormat', 'numberLocale', 'timezone',
  'pricesIncludeTax', 'roundOffTotals', 'inventoryEnabled', 'defaultPaymentTermId', 'invoiceNotes', 'invoiceTerms', 'eInvoicingEnabled', 'gstFilingFrequency',
] as const;

/**
 * Module 16 — the organisation's business profile and preferences, the books
 * lock date, document numbering, payment terms and per-user preferences.
 */
export class SettingsService {
  constructor(private readonly repo = new SettingsRepository()) {}

  /** Creates the defaults of a newly provisioned organisation (idempotent). */
  seedDefaults(db: TenantDb, organisationId: number, legalName: string): Promise<void> {
    return this.repo.seedDefaults(db, organisationId, legalName);
  }

  /** Settings of the organisation; every provisioned organisation has them. */
  async get(db: TenantDb, organisationId: number): Promise<OrgSettings> {
    const s = await this.repo.find(db, organisationId);
    if (!s) throw serviceUnavailable('Organisation settings are not initialised yet. Please retry shortly.');
    return s;
  }

  async update(ctx: ServiceContext, input: SettingsUpdateInput): Promise<OrgSettings> {
    return inTransaction(ctx.db, async (tx) => {
      const before = await this.get(tx, ctx.organisationId);
      const { version, ...changes } = input;
      const next = { ...before, ...changes };
      this.validateGst(next);
      if (changes.defaultPaymentTermId && !(await this.repo.findTerm(tx, ctx.organisationId, changes.defaultPaymentTermId))) {
        throw businessRule('payment_term_unknown', 'The default payment term does not exist.');
      }
      const count = await this.repo.update(tx, ctx.organisationId, version, changes);
      assertVersionedUpdate(count, true, 'Organisation settings');
      const after = await this.get(tx, ctx.organisationId);
      const diff = diffFields(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, AUDITED_FIELDS);
      if (diff) {
        await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'settings.updated', entityType: 'settings', entityId: ctx.organisationId, changes: diff });
        await emitEvent(tx, ctx.organisationId, {
          eventType: SettingsEvents.updated.eventType,
          aggregateType: 'settings',
          aggregateId: String(ctx.organisationId),
          idempotencyKey: `settings:${String(ctx.organisationId)}:v${String(after.version)}`,
          correlationId: ctx.actor.requestId,
          payload: { version: after.version, changedFields: Object.keys(diff) },
        });
      }
      return after;
    });
  }

  private validateGst(s: Pick<OrgSettings, 'gstRegistered' | 'gstin' | 'pan' | 'stateCode' | 'compositionScheme' | 'eInvoicingEnabled'>): void {
    if (s.gstin) {
      const problem = gstinProblem(s.gstin);
      if (problem) throw businessRule('gstin_invalid', GSTIN_MESSAGES[problem]);
      if (s.stateCode && s.stateCode !== stateCodeOfGstin(s.gstin)) {
        throw businessRule('state_mismatch', 'The business state must match the state code of the GSTIN.');
      }
      if (s.pan && s.pan !== panOfGstin(s.gstin)) throw businessRule('pan_mismatch', 'The PAN must match the PAN inside the GSTIN.');
    }
    if (s.gstRegistered && (!s.gstin || !s.stateCode)) {
      throw businessRule('gst_registration_incomplete', 'A GST-registered business needs its GSTIN and state.');
    }
    if (s.compositionScheme && !s.gstRegistered) throw businessRule('composition_requires_registration', 'The composition scheme applies only to registered businesses.');
    if (s.eInvoicingEnabled && (!s.gstRegistered || s.compositionScheme)) {
      throw businessRule('e_invoicing_requires_registration', 'e-Invoicing applies only to businesses registered under the regular GST scheme (turn it off before changing the registration).');
    }
  }

  /**
   * Closes (or reopens) the books up to a date. Postings dated on or before
   * the lock date are refused by the posting service and by the database.
   */
  async setLockDate(ctx: ServiceContext, lockDate: string | null, reason: string): Promise<OrgSettings> {
    return inTransaction(ctx.db, async (tx) => {
      const before = await this.get(tx, ctx.organisationId);
      const count = await this.repo.update(tx, ctx.organisationId, before.version, { lockDate: lockDate === null ? null : toDbDate(lockDate) });
      assertVersionedUpdate(count, true, 'Organisation settings');
      const from = fromDbDateOrNull(before.lockDate);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: lockDate === null ? 'books.unlocked' : 'books.locked',
        entityType: 'settings',
        entityId: ctx.organisationId,
        changes: { lockDate: { from, to: lockDate } },
        metadata: { reason },
      });
      return this.get(tx, ctx.organisationId);
    });
  }

  /** The lock date as YYYY-MM-DD, or null when no period is locked. */
  async lockDateOf(db: TenantDb, organisationId: number): Promise<string | null> {
    const s = await this.repo.find(db, organisationId);
    return fromDbDateOrNull(s?.lockDate ?? null);
  }

  // ---- document numbering ----------------------------------------------------

  /** Allocates the next document number inside the caller's transaction. */
  async nextNumber(ctx: TxContext, documentType: DocumentType): Promise<string> {
    let taken = await this.repo.takeNext(ctx.db, ctx.organisationId, documentType);
    if (!taken) {
      await ctx.db.numberSeries.createMany({
        data: [{ organisationId: ctx.organisationId, documentType, ...DEFAULT_NUMBER_SERIES[documentType] }],
        skipDuplicates: true,
      });
      taken = await this.repo.takeNext(ctx.db, ctx.organisationId, documentType);
    }
    if (!taken) throw new Error(`number series ${documentType} unavailable`);
    return `${taken.prefix}${String(taken.number).padStart(taken.padding, '0')}`;
  }

  listSeries(ctx: ServiceContext) {
    return this.repo.listSeries(ctx.db, ctx.organisationId);
  }

  async updateSeries(ctx: ServiceContext, documentType: DocumentType, input: { prefix?: string | undefined; nextNumber?: number | undefined; padding?: number | undefined }) {
    return inTransaction(ctx.db, async (tx) => {
      const before = (await this.repo.listSeries(tx, ctx.organisationId)).find((s) => s.documentType === documentType);
      if (!before) throw notFound('Number series');
      const data = Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([, v]) => v !== undefined));
      await this.repo.updateSeries(tx, ctx.organisationId, documentType, data);
      const after = (await this.repo.listSeries(tx, ctx.organisationId)).find((s) => s.documentType === documentType);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'number_series.updated',
        entityType: 'number_series',
        entityId: documentType,
        changes: diffFields(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, ['prefix', 'nextNumber', 'padding']),
      });
      return after;
    });
  }

  // ---- payment terms -----------------------------------------------------------

  listTerms(ctx: ServiceContext): Promise<PaymentTerm[]> {
    return this.repo.listTerms(ctx.db, ctx.organisationId);
  }

  async createTerm(ctx: ServiceContext, name: string, days: number): Promise<PaymentTerm> {
    return inTransaction(ctx.db, async (tx) => {
      const term = await this.repo.createTerm(tx, ctx.organisationId, name, days);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'payment_term.created', entityType: 'payment_term', entityId: term.id, metadata: { name, days } });
      return term;
    });
  }

  async updateTerm(ctx: ServiceContext, id: string, name: string, days: number): Promise<PaymentTerm> {
    return inTransaction(ctx.db, async (tx) => {
      const before = await this.repo.findTerm(tx, ctx.organisationId, id);
      if (!before) throw notFound('Payment term');
      await this.repo.updateTerm(tx, ctx.organisationId, id, name, days);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'payment_term.updated',
        entityType: 'payment_term',
        entityId: id,
        changes: diffFields(before, { ...before, name, days }, ['name', 'days']),
      });
      return { ...before, name, days };
    });
  }

  async deleteTerm(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const settings = await this.get(tx, ctx.organisationId);
      if (settings.defaultPaymentTermId === id) throw conflict('This is the default payment term; choose another default first.');
      if ((await this.repo.deleteTerm(tx, ctx.organisationId, id)) === 0) throw notFound('Payment term');
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'payment_term.deleted', entityType: 'payment_term', entityId: id });
    });
  }

  /** Default credit period in days for new documents. */
  async defaultTermDays(db: TenantDb, organisationId: number): Promise<number> {
    const s = await this.get(db, organisationId);
    if (!s.defaultPaymentTermId) return 0;
    return (await this.repo.findTerm(db, organisationId, s.defaultPaymentTermId))?.days ?? 0;
  }

  // ---- user preferences ----------------------------------------------------------

  async getPreferences(ctx: ServiceContext, userId: number): Promise<Pick<UserPreference, 'theme' | 'preferences'>> {
    const p = await this.repo.findPreferences(ctx.db, ctx.organisationId, userId);
    return { theme: p?.theme ?? 'system', preferences: p?.preferences ?? {} };
  }

  async setPreferences(ctx: ServiceContext, userId: number, theme: string, preferences: Record<string, string | number | boolean | null>) {
    const p = await this.repo.upsertPreferences(ctx.db, ctx.organisationId, userId, theme, preferences);
    return { theme: p.theme, preferences: p.preferences };
  }
}

export const settingsService = new SettingsService();
