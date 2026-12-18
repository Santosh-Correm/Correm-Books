import { AppError, businessRule, forbidden, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint, translateDatabaseError } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, fromDbDateOrNull, money, nameKey, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { BillStatus, RecurringProfileStatus } from '../../../generated/tenant/client.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { describeRecurrence, nextOccurrence, type Recurrence } from '../../shared/recurrence.js';
import { storedLineAsInput } from '../../shared/stored-lines.js';
import { vendorService } from '../../vendors/index.js';
import { dueOccurrences, generatedBillNumber, nextRunFrom } from '../domain/recurring-bills.js';
import { PurchaseEvents } from '../events/purchases.events.js';
import { RecurringBillRepository, type RecurringBillFilter, type RecurringBillFull, type RecurringBillRunWithBill } from '../repositories/recurring-bill.repository.js';
import type { RecurringBillCreateInput, RecurringBillUpdateInput } from '../validators/recurring-bill.schema.js';
import { billService } from './bill.service.js';
import { computePurchaseDocument } from './purchase-document.js';

registerUniqueConstraint('recurring_bills_name_key', 'A recurring bill profile with this name already exists.', 'profileName');
registerUniqueConstraint('recurring_bills_number_key', 'A recurring bill profile with this number already exists.');
registerUniqueConstraint('recurring_bill_runs_occurrence_key', 'A bill was already created for this occurrence of the profile.');

/** At most this many occurrences of one profile are made in one pass (the rest follow on the next pass). */
export const MAX_OCCURRENCES_PER_PASS = 24;
/** Runs shown with a profile (most recent first). */
const RUNS_SHOWN = 100;
const MAX_ERROR_LENGTH = 1000;

export interface GeneratedBill {
  id: string;
  billNumber: string;
  occurrenceDate: string;
  status: BillStatus;
}

export interface GenerationResult {
  created: number;
  bills: GeneratedBill[];
  /** Why the pass stopped or a bill stayed a draft (also stored on the profile as lastError); null when all went well. */
  error: string | null;
}

export interface RecurringBillView {
  profile: RecurringBillFull;
  runs: RecurringBillRunWithBill[];
  runCount: number;
}

type CreatedBy = 'system' | 'user';

const scheduleOf = (p: { startDate: Date; endDate: Date | null; frequencyUnit: Recurrence['unit']; frequencyInterval: number }): Recurrence => ({
  start: fromDbDate(p.startDate),
  unit: p.frequencyUnit,
  interval: p.frequencyInterval,
  end: fromDbDateOrNull(p.endDate),
});

/** A safe, user-facing reason for a failure (internal errors are never shown). */
function reasonOf(err: unknown): string {
  if (err instanceof AppError) return err.message;
  const translated = translateDatabaseError(err);
  if (translated) return translated.message;
  return 'An unexpected error stopped CORREM BOOKS from creating the bill; it is tried again on the next run.';
}

const autoApproveForbidden = () => forbidden('Only users who may approve bills can set a profile to approve its bills automatically.');

/**
 * Module 4 — recurring bills: a bill template plus a schedule (every N weeks,
 * months or years from a start date, until an end date or for ever). On each
 * occurrence date a bill is made from it — approved and posted (an open bill,
 * as Zoho Books makes them; the default when the creator may approve bills) or
 * left as a draft, as the profile says.
 *
 *   active ⇄ stopped (by hand);  active → expired (no occurrences left)
 *
 * One run row per occurrence date (unique) and the profile row lock make
 * generation idempotent: the same occurrence never gets two bills, however
 * many workers or users ask at the same time. Each occurrence is made in its
 * own transaction; approval follows in another, so a bill that cannot be
 * approved stays as a draft and the profile records why.
 */
export class RecurringBillService {
  constructor(private readonly repo = new RecurringBillRepository()) {}

  async create(ctx: ServiceContext, input: RecurringBillCreateInput, opts: { mayApprove: boolean }): Promise<RecurringBillView> {
    if (input.autoApprove && !opts.mayApprove) throw autoApproveForbidden();
    const today = todayIst();
    const created = await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const startDate = input.startDate ?? today;
      if (startDate < today) throw businessRule('invalid_date', 'The start date cannot be in the past; choose today or a later date.');
      const endDate = input.endDate ?? null;
      if (endDate !== null && endDate < startDate) throw businessRule('invalid_date', 'The end date cannot be before the start date.');
      const schedule: Recurrence = { start: startDate, unit: input.frequencyUnit, interval: input.frequencyInterval ?? 1, end: endDate };
      const next = nextOccurrence(schedule, startDate);
      const prepared = await this.prepare(txc, input);
      const profileNumber = await settingsService.nextNumber(txc, 'recurring_bill');
      const profile = await this.repo.create(
        tx,
        {
          ...prepared.header,
          organisationId: ctx.organisationId,
          profileName: input.profileName,
          nameKey: nameKey(input.profileName),
          profileNumber,
          frequencyUnit: schedule.unit,
          frequencyInterval: schedule.interval,
          startDate: toDbDate(startDate),
          endDate: endDate === null ? null : toDbDate(endDate),
          nextRunDate: next === null ? null : toDbDate(next),
          status: next === null ? 'expired' : 'active',
          // Like Zoho Books, profiles make open (approved) bills by default — when the user may approve bills.
          autoApprove: input.autoApprove ?? opts.mayApprove,
          paymentTermDays: input.paymentTermDays ?? null,
          orderNumber: input.orderNumber ?? null,
          notes: input.notes ?? null,
        },
        prepared.lineRows(ctx.organisationId),
      );
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'recurring_bill.created',
        entityType: 'recurring_bill',
        entityId: profile.id,
        metadata: { profileName: profile.profileName, profileNumber, schedule: describeRecurrence(schedule.unit, schedule.interval), startDate, endDate, autoApprove: profile.autoApprove, total: money(profile.total) },
      });
      return profile;
    });
    // A bill due today is made once the profile is saved; if it fails, the profile records why.
    if (created.nextRunDate && fromDbDate(created.nextRunDate) <= today) await this.generateDue(ctx, created.id, today, 'user', opts.mayApprove);
    return this.view(ctx, created.id);
  }

  async update(ctx: ServiceContext, id: string, input: RecurringBillUpdateInput, opts: { mayApprove: boolean }): Promise<RecurringBillView> {
    const today = todayIst();
    const due = await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      const autoApprove = input.autoApprove ?? before.autoApprove;
      if (autoApprove && !opts.mayApprove) throw autoApproveForbidden();

      const old = scheduleOf(before);
      const startDate = input.startDate ?? old.start;
      if (startDate !== old.start && startDate < today) throw businessRule('invalid_date', 'The start date can only be moved to today or a later date.');
      const endDate = input.endDate === undefined ? (old.end ?? null) : input.endDate;
      if (endDate !== null && endDate < startDate) throw businessRule('invalid_date', 'The end date cannot be before the start date.');
      const schedule: Recurrence = { start: startDate, unit: input.frequencyUnit ?? old.unit, interval: input.frequencyInterval ?? old.interval, end: endDate };
      const scheduleChanged = schedule.start !== old.start || schedule.unit !== old.unit || schedule.interval !== old.interval || schedule.end !== (old.end ?? null);

      const vendorChanged = input.vendorId !== undefined && input.vendorId !== before.vendorId;
      const prepared = await this.prepare(txc, {
        vendorId: input.vendorId ?? before.vendorId,
        sourceOfSupply: input.sourceOfSupply ?? (vendorChanged ? undefined : before.sourceOfSupply),
        reverseCharge: input.reverseCharge ?? before.reverseCharge,
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        lines: input.lines ?? before.lines.map((l) => storedLineAsInput(l)),
      });

      let state: { nextRunDate: Date | null; status: RecurringProfileStatus; stoppedAt: Date | null } | Record<string, never> = {};
      if (scheduleChanged) {
        const next = nextRunFrom(schedule, today, fromDbDateOrNull(before.lastRunDate));
        // A stopped profile stays stopped (with its new next date) unless nothing is left of the schedule.
        const status: RecurringProfileStatus = next === null ? 'expired' : before.status === 'stopped' ? 'stopped' : 'active';
        state = { nextRunDate: next === null ? null : toDbDate(next), status, stoppedAt: status === 'stopped' ? before.stoppedAt : null };
      }
      const profileName = input.profileName ?? before.profileName;
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, input.version, {
          ...prepared.header,
          ...state,
          profileName,
          nameKey: nameKey(profileName),
          frequencyUnit: schedule.unit,
          frequencyInterval: schedule.interval,
          startDate: toDbDate(schedule.start),
          endDate: endDate === null ? null : toDbDate(endDate),
          autoApprove,
          paymentTermDays: input.paymentTermDays === undefined ? before.paymentTermDays : input.paymentTermDays,
          orderNumber: input.orderNumber === undefined ? before.orderNumber : input.orderNumber,
          notes: input.notes === undefined ? before.notes : input.notes,
        }),
        true,
        'Recurring bill',
      );
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'recurring_bill.updated',
        entityType: 'recurring_bill',
        entityId: id,
        changes: {
          total: { from: money(before.total), to: money(after.total) },
          ...(scheduleChanged
            ? {
                schedule: { from: describeRecurrence(old.unit, old.interval), to: describeRecurrence(schedule.unit, schedule.interval) },
                nextRunDate: { from: fromDbDateOrNull(before.nextRunDate), to: fromDbDateOrNull(after.nextRunDate) },
              }
            : {}),
          ...(before.autoApprove !== after.autoApprove ? { autoApprove: { from: before.autoApprove, to: after.autoApprove } } : {}),
        },
      });
      return after.status === 'active' && after.nextRunDate !== null && fromDbDate(after.nextRunDate) <= today;
    });
    // A schedule moved to start today makes today's bill right away, as on create.
    if (due) await this.generateDue(ctx, id, today, 'user', opts.mayApprove);
    return this.view(ctx, id);
  }

  /** Deletes the profile and its schedule; the bills it already made are kept. */
  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const p = await this.locked({ ...ctx, db: tx }, id);
      const { total } = await this.repo.runs(tx, ctx.organisationId, id, 0);
      if (!(await this.repo.delete(tx, ctx.organisationId, id))) throw notFound('Recurring bill');
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'recurring_bill.deleted',
        entityType: 'recurring_bill',
        entityId: id,
        metadata: { profileName: p.profileName, profileNumber: p.profileNumber, billsKept: total },
      });
    });
  }

  async stop(ctx: ServiceContext, id: string, version: number): Promise<RecurringBillView> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const p = await this.locked(txc, id);
      if (p.status !== 'active') throw invalidTransition('Recurring bill', p.status, 'stopped');
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'stopped', stoppedAt: new Date() }), true, 'Recurring bill');
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'recurring_bill.stopped', entityType: 'recurring_bill', entityId: id, metadata: { profileName: p.profileName } });
    });
    return this.view(ctx, id);
  }

  /** Resumes a stopped profile from the first occurrence on or after today (missed ones are not made up). */
  async resume(ctx: ServiceContext, id: string, version: number, opts: { mayApprove: boolean }): Promise<RecurringBillView> {
    const today = todayIst();
    const next = await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const p = await this.locked(txc, id);
      if (p.status !== 'stopped') throw invalidTransition('Recurring bill', p.status, 'resumed');
      // Resuming restarts automatic approval by the scheduler: only an approver may do that.
      if (p.autoApprove && !opts.mayApprove) throw forbidden('Only users who may approve bills can resume a profile that approves its bills automatically.');
      const nextDate = nextRunFrom(scheduleOf(p), today, fromDbDateOrNull(p.lastRunDate));
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, version, { status: nextDate === null ? 'expired' : 'active', nextRunDate: nextDate === null ? null : toDbDate(nextDate), stoppedAt: null }),
        true,
        'Recurring bill',
      );
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'recurring_bill.resumed',
        entityType: 'recurring_bill',
        entityId: id,
        metadata: { profileName: p.profileName, nextRunDate: nextDate, expired: nextDate === null },
      });
      return nextDate;
    });
    if (next !== null && next <= today) await this.generateDue(ctx, id, today, 'user', opts.mayApprove);
    return this.view(ctx, id);
  }

  /** "Create due bills now": every occurrence not yet made that is dated on or before today. */
  async generate(ctx: ServiceContext, id: string, opts: { mayApprove: boolean }): Promise<GenerationResult> {
    const today = todayIst();
    const p = await this.get(ctx, id);
    if (p.status === 'stopped') throw businessRule('recurring_bill_stopped', `Profile ${p.profileName} is stopped; resume it to create bills.`);
    if (dueOccurrences(scheduleOf(p), fromDbDateOrNull(p.nextRunDate), today, 1).length === 0) {
      throw businessRule('nothing_due', p.nextRunDate ? `No bill is due yet; the next one is dated ${fromDbDate(p.nextRunDate)}.` : 'This profile has expired; no bills are left to create.');
    }
    const result = await this.generateDue(ctx, id, today, 'user', opts.mayApprove);
    if (result.created === 0 && result.error === null) throw businessRule('nothing_due', 'No bill is due: it was created a moment ago.');
    return result;
  }

  /**
   * The scheduler's pass for one organisation: every active profile with a
   * bill due on or before `today`. Never throws for a single profile's
   * failure; that is recorded on the profile (lastError) and counted.
   */
  async generateAllDue(ctx: ServiceContext, today: string): Promise<{ profiles: number; created: number; failed: number }> {
    const ids = await this.repo.dueIds(ctx.db, ctx.organisationId, toDbDate(today));
    let created = 0;
    let failed = 0;
    for (const id of ids) {
      const r = await this.generateDue(ctx, id, today, 'system', true);
      created += r.created;
      if (r.error !== null) failed += 1;
    }
    return { profiles: ids.length, created, failed };
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<RecurringBillFull> {
    const p = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!p) throw notFound('Recurring bill');
    return p;
  }

  async view(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<RecurringBillView> {
    const profile = await this.get(ctx, id);
    const { rows, total } = await this.repo.runs(ctx.db, ctx.organisationId, id, RUNS_SHOWN);
    return { profile, runs: rows, runCount: total };
  }

  list(ctx: ServiceContext, f: RecurringBillFilter, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- generation ---------------------------------------------------------------

  /**
   * Makes the due occurrences of one profile, one transaction each; never throws (failures are recorded).
   * `mayApprove`: whether the one asking may approve bills (the scheduler may; a user without that permission gets drafts).
   *
   * A bill that cannot be approved stays a draft and the pass goes on; a bill that cannot be created
   * stops the pass (nothing of that occurrence is saved, so the next pass tries it again). The last
   * problem of the pass is stored on the profile once the pass ends, so a later occurrence that went
   * well (which clears lastError) cannot hide it.
   */
  private async generateDue(ctx: ServiceContext, id: string, today: string, createdBy: CreatedBy, mayApprove: boolean): Promise<GenerationResult> {
    const bills: GeneratedBill[] = [];
    let error: string | null = null;
    for (let i = 0; i < MAX_OCCURRENCES_PER_PASS; i++) {
      let made: Awaited<ReturnType<RecurringBillService['createOccurrence']>>;
      try {
        made = await inTransaction(ctx.db, (tx) => this.createOccurrence({ ...ctx, db: tx }, id, today, createdBy));
      } catch (err) {
        error = reasonOf(err);
        break;
      }
      if (made.kind === 'none') break;
      if (made.kind === 'skipped') continue;
      let status: BillStatus = 'draft';
      if (made.autoApprove && !mayApprove) {
        error = `Bill ${made.billNumber} was created as a draft: approving bills needs the approve permission, so someone who has it must approve this one.`;
      } else if (made.autoApprove) {
        try {
          status = (await billService.approve(ctx, made.billId, made.billVersion)).status;
        } catch (err) {
          error = `Bill ${made.billNumber} was created as a draft: ${reasonOf(err)}`;
        }
      }
      bills.push({ id: made.billId, billNumber: made.billNumber, occurrenceDate: made.occurrenceDate, status });
    }
    if (error !== null) await this.recordError(ctx, id, error);
    return { created: bills.length, bills, error };
  }

  /** One occurrence, inside its transaction: lock, run row, draft bill, schedule advanced. */
  private async createOccurrence(ctx: TxContext, id: string, today: string, createdBy: CreatedBy) {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) return { kind: 'none' as const };
    const p = await this.get(ctx, id);
    if (p.status !== 'active' || p.nextRunDate === null || fromDbDate(p.nextRunDate) > today) return { kind: 'none' as const };
    const occurrenceDate = fromDbDate(p.nextRunDate);
    const following = nextOccurrence(scheduleOf(p), occurrenceDate, { strictlyAfter: true });
    const advance = async (): Promise<void> => {
      const count = await this.repo.update(ctx.db, ctx.organisationId, id, p.version, {
        lastRunDate: toDbDate(occurrenceDate),
        nextRunDate: following === null ? null : toDbDate(following),
        status: following === null ? 'expired' : 'active',
        lastError: null,
        lastErrorAt: null,
      });
      assertVersionedUpdate(count, true, 'Recurring bill');
    };
    // Never two bills for one occurrence: a run that already exists only moves the schedule on.
    if (await this.repo.findRun(ctx.db, ctx.organisationId, id, p.nextRunDate)) {
      await advance();
      return { kind: 'skipped' as const };
    }
    const run = await this.repo.createRun(ctx.db, { organisationId: ctx.organisationId, recurringBillId: id, occurrenceDate: p.nextRunDate, createdByType: createdBy });
    const bill = await billService.createIn(ctx, {
      vendorId: p.vendorId,
      billNumber: generatedBillNumber(p.profileNumber, occurrenceDate),
      billDate: occurrenceDate,
      ...(p.paymentTermDays !== null ? { paymentTermDays: p.paymentTermDays } : {}),
      orderNumber: p.orderNumber,
      sourceOfSupply: p.sourceOfSupply,
      reverseCharge: p.reverseCharge,
      taxInclusive: p.taxInclusive,
      notes: p.notes,
      lines: p.lines.map((l) => storedLineAsInput(l)),
    });
    await this.repo.setRunBill(ctx.db, ctx.organisationId, run.id, bill.id);
    await advance();
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, {
      action: 'recurring_bill.bill_created',
      entityType: 'recurring_bill',
      entityId: id,
      metadata: { profileName: p.profileName, occurrenceDate, billId: bill.id, billNumber: bill.billNumber, createdByType: createdBy, nextRunDate: following },
    });
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType: PurchaseEvents.recurringBillCreated.eventType,
      aggregateType: 'recurring_bill',
      aggregateId: id,
      idempotencyKey: `recurring_bill:${id}:occurrence:${occurrenceDate}`,
      correlationId: ctx.actor.requestId,
      payload: { recurringBillId: id, profileNumber: p.profileNumber, vendorId: p.vendorId, occurrenceDate, billId: bill.id, billNumber: bill.billNumber, createdByType: createdBy },
    });
    return { kind: 'created' as const, billId: bill.id, billNumber: bill.billNumber, billVersion: bill.version, occurrenceDate, autoApprove: p.autoApprove };
  }

  /** Stores the failure on the profile in its own transaction (best effort: the next pass tries again anyway). */
  private async recordError(ctx: ServiceContext, id: string, message: string): Promise<void> {
    try {
      await inTransaction(ctx.db, async (tx) => {
        if (!(await this.repo.lock(tx, ctx.organisationId, id))) return;
        await this.repo.recordError(tx, ctx.organisationId, id, message.slice(0, MAX_ERROR_LENGTH));
        await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'recurring_bill.generation_failed', entityType: 'recurring_bill', entityId: id, metadata: { reason: message.slice(0, MAX_ERROR_LENGTH) } });
      });
    } catch {
      // The database refused even this; nothing more can be stored now.
    }
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<RecurringBillFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Recurring bill');
    return this.get(ctx, id);
  }

  /** Vendor and amounts as of this edit (each bill is computed again when it is made). */
  private async prepare(ctx: TxContext, input: Pick<RecurringBillCreateInput, 'vendorId' | 'sourceOfSupply' | 'reverseCharge' | 'taxInclusive' | 'lines'>) {
    const vendor = await vendorService.requireActive(ctx, input.vendorId);
    const doc = await computePurchaseDocument(ctx, vendor, input);
    return { header: { ...doc.header, vendorId: vendor.id }, lineRows: doc.lineRows };
  }
}

export const recurringBillService = new RecurringBillService();
