import { AppError, businessRule, forbidden, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint, translateDatabaseError } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, fromDbDateOrNull, money, nameKey, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Prisma, RecurringInvoice, RecurringProfileStatus } from '../../../generated/tenant/client.js';
import { customerService } from '../../customers/index.js';
import { auditService } from '../../security/index.js';
import { describeRecurrence } from '../../shared/recurrence.js';
import { storedLineAsInput } from '../../shared/stored-lines.js';
import {
  MAX_OCCURRENCES_PER_PASS,
  nextRunFrom,
  occurrenceAfter,
  scheduleChanged,
  statusAfterReschedule,
  type ProfileSchedule,
} from '../domain/recurring-schedule.js';
import { SalesEvents } from '../events/sales.events.js';
import { RecurringInvoiceRepository, type RecurringFilter, type RecurringInvoiceFull } from '../repositories/recurring-invoice.repository.js';
import type { RecurringInvoiceCreateInput, RecurringInvoiceUpdateInput } from '../validators/recurring-invoice.schema.js';
import { invoiceService } from './invoice.service.js';
import { computeSalesDocument } from './sales-document.js';

registerUniqueConstraint('recurring_invoices_name_key', 'A recurring invoice profile with this name already exists.', 'profileName');

const ENTITY = 'Recurring invoice';

/** Who asks for invoices: the scheduler ('system') or a person ('user'). */
export type CreatedBy = 'system' | 'user';

/** One invoice made for one occurrence. `status` is the invoice's real status (approved only if approval succeeded). */
export interface GeneratedInvoice {
  occurrenceDate: string;
  invoiceId: string;
  invoiceNumber: string;
  status: string;
  total: string;
}

export interface GenerationOutcome {
  created: GeneratedInvoice[];
  /** Why the pass stopped early (the occurrence is retried on the next pass), if it did. */
  failure: unknown;
}

/** What the caller may do beyond the endpoint's own permission. */
export interface ProfilePermissions {
  /** The caller may approve invoices (needed to make a profile approve automatically). */
  canApprove: boolean;
}

const scheduleOf = (p: Pick<RecurringInvoice, 'frequencyUnit' | 'frequencyInterval' | 'startDate' | 'endDate'>): ProfileSchedule => ({
  unit: p.frequencyUnit,
  interval: p.frequencyInterval,
  start: fromDbDate(p.startDate),
  end: fromDbDateOrNull(p.endDate),
});

/** A message that is safe to store and show: business errors as they are, anything else generically. */
function failureMessage(err: unknown): string {
  const known = err instanceof AppError ? err : translateDatabaseError(err);
  return known ? known.message : 'The invoice could not be created because of an unexpected error. It will be tried again.';
}

/**
 * Module 3 — recurring invoices (Zoho's "Recurring Invoices"). A profile is
 * a template (customer, lines, terms) plus a schedule; on each occurrence date
 * an invoice is made from it — a draft, or approved and posted when the
 * profile says so.
 *
 *   active ⇄ stopped (by hand);  active → expired (no occurrence left)
 *
 * Generation is idempotent: each occurrence claims a run row that is unique
 * per profile and date, inside a transaction that holds the profile's row
 * lock, so concurrent passes (scheduler, "create now", several workers)
 * never invoice the same occurrence twice.
 */
export class RecurringInvoiceService {
  constructor(private readonly repo = new RecurringInvoiceRepository()) {}

  /**
   * Creates an active profile. When its first invoice is due today, that
   * invoice is made right after the profile is saved; if making it fails the
   * profile is still saved and the failure is recorded on it.
   */
  async create(ctx: ServiceContext, input: RecurringInvoiceCreateInput, perms: ProfilePermissions): Promise<RecurringInvoiceFull> {
    const today = todayIst();
    if (input.autoApprove && !perms.canApprove) throw forbidden('Only people who may approve invoices can make a profile that approves its invoices automatically.');
    if (input.startDate < today) throw businessRule('start_date_past', 'The start date must be today or a later date.');
    const schedule: ProfileSchedule = { unit: input.frequencyUnit, interval: input.frequencyInterval ?? 1, start: input.startDate, end: input.endDate ?? null };
    if (schedule.end !== null && schedule.end < schedule.start) throw businessRule('invalid_date', 'The end date cannot be before the start date.');
    const next = nextRunFrom(schedule, today, null);

    const profile = await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input);
      const p = await this.repo.create(
        tx,
        {
          ...prepared.header,
          organisationId: ctx.organisationId,
          profileName: input.profileName,
          nameKey: nameKey(input.profileName),
          frequencyUnit: schedule.unit,
          frequencyInterval: schedule.interval,
          startDate: toDbDate(schedule.start),
          endDate: schedule.end ? toDbDate(schedule.end) : null,
          nextRunDate: next ? toDbDate(next) : null,
          status: next ? 'active' : 'expired',
          autoApprove: input.autoApprove ?? false,
          paymentTermDays: input.paymentTermDays ?? null,
          orderNumber: input.orderNumber ?? null,
        },
        prepared.lineRows(ctx.organisationId),
      );
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'recurring_invoice.created',
        entityType: 'recurring_invoice',
        entityId: p.id,
        metadata: {
          profileName: p.profileName,
          frequency: describeRecurrence(schedule.unit, schedule.interval),
          startDate: schedule.start,
          endDate: schedule.end,
          autoApprove: p.autoApprove,
          total: money(p.total),
        },
      });
      return p;
    });

    if (next === today) await this.generateDue(ctx, profile.id, today, 'user', perms.canApprove);
    return this.get(ctx, profile.id);
  }

  /**
   * Edits a profile. A change of schedule recomputes the next run date: the
   * first occurrence on or after today that is later than the last invoice.
   * The start date may only move to today or later.
   */
  async update(ctx: ServiceContext, id: string, input: RecurringInvoiceUpdateInput, perms: ProfilePermissions): Promise<RecurringInvoiceFull> {
    const today = todayIst();
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      const autoApprove = input.autoApprove ?? before.autoApprove;
      if (autoApprove && !perms.canApprove) throw forbidden('Only people who may approve invoices can change a profile that approves its invoices automatically.');
      const was = scheduleOf(before);
      const schedule: ProfileSchedule = {
        unit: input.frequencyUnit ?? was.unit,
        interval: input.frequencyInterval ?? was.interval,
        start: input.startDate ?? was.start,
        end: input.endDate === undefined ? was.end : input.endDate,
      };
      if (schedule.start !== was.start && schedule.start < today) throw businessRule('start_date_past', 'The start date can only move to today or a later date.');
      if (schedule.end !== null && schedule.end < schedule.start) throw businessRule('invalid_date', 'The end date cannot be before the start date.');

      const merged: RecurringInvoiceCreateInput = {
        profileName: input.profileName ?? before.profileName,
        customerId: input.customerId ?? before.customerId,
        frequencyUnit: schedule.unit,
        frequencyInterval: schedule.interval,
        startDate: schedule.start,
        endDate: schedule.end,
        paymentTermDays: input.paymentTermDays === undefined ? before.paymentTermDays : input.paymentTermDays,
        autoApprove,
        orderNumber: input.orderNumber === undefined ? before.orderNumber : input.orderNumber,
        placeOfSupply: input.placeOfSupply ?? (input.customerId ? undefined : before.placeOfSupply),
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        terms: input.terms === undefined ? before.terms : input.terms,
        lines: input.lines ?? before.lines.map((l) => storedLineAsInput(l)),
      };
      const prepared = await this.prepare(txc, merged);

      let timing: Prisma.RecurringInvoiceUncheckedUpdateManyInput = {};
      if (scheduleChanged(was, schedule)) {
        const next = nextRunFrom(schedule, today, fromDbDateOrNull(before.lastRunDate));
        const status = statusAfterReschedule(before.status, next);
        timing = { nextRunDate: next ? toDbDate(next) : null, status, stoppedAt: status === 'stopped' ? before.stoppedAt : null };
      }
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, input.version, {
          ...prepared.header,
          profileName: merged.profileName,
          nameKey: nameKey(merged.profileName),
          frequencyUnit: schedule.unit,
          frequencyInterval: schedule.interval,
          startDate: toDbDate(schedule.start),
          endDate: schedule.end ? toDbDate(schedule.end) : null,
          paymentTermDays: merged.paymentTermDays ?? null,
          autoApprove,
          orderNumber: merged.orderNumber ?? null,
          ...timing,
        }),
        true,
        ENTITY,
      );
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'recurring_invoice.updated',
        entityType: 'recurring_invoice',
        entityId: id,
        changes: Object.fromEntries(
          (
            [
              ['profileName', before.profileName, after.profileName],
              ['customerId', before.customerId, after.customerId],
              ['frequency', describeRecurrence(was.unit, was.interval), describeRecurrence(schedule.unit, schedule.interval)],
              ['startDate', was.start, schedule.start],
              ['endDate', was.end, schedule.end],
              ['nextRunDate', fromDbDateOrNull(before.nextRunDate), fromDbDateOrNull(after.nextRunDate)],
              ['status', before.status, after.status],
              ['autoApprove', before.autoApprove, after.autoApprove],
              ['total', money(before.total), money(after.total)],
            ] as const
          )
            .filter(([, from, to]) => from !== to)
            .map(([k, from, to]) => [k, { from, to }]),
        ),
      });
      if (before.status !== 'expired' && after.status === 'expired') await this.emit(txc, SalesEvents.recurringInvoiceExpired.eventType, after, `expired:v${String(after.version)}`);
    });
    return this.get(ctx, id);
  }

  /** Deletes a profile in any status; the invoices it already made are kept. */
  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const p = await this.locked({ ...ctx, db: tx }, id);
      await this.repo.delete(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'recurring_invoice.deleted',
        entityType: 'recurring_invoice',
        entityId: id,
        metadata: { profileName: p.profileName, invoicesMade: p._count.runs },
      });
    });
  }

  /** Stops an active profile: no invoices are made until it is resumed. */
  async stop(ctx: ServiceContext, id: string, version: number): Promise<RecurringInvoiceFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const p = await this.locked(txc, id);
      if (p.status !== 'active') throw invalidTransition(ENTITY, p.status, 'stopped');
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'stopped', stoppedAt: new Date() }), true, ENTITY);
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'recurring_invoice.stopped', entityType: 'recurring_invoice', entityId: id, metadata: { profileName: p.profileName } });
      await this.emit(txc, SalesEvents.recurringInvoiceStopped.eventType, after, `stopped:v${String(after.version)}`);
      return after;
    });
  }

  /**
   * Resumes a stopped profile from today: occurrences missed while it was
   * stopped are skipped. With no occurrence left it expires. An invoice due
   * today is made right away (a failure is recorded on the profile).
   */
  async resume(ctx: ServiceContext, id: string, version: number, perms: ProfilePermissions): Promise<RecurringInvoiceFull> {
    const today = todayIst();
    const next = await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const p = await this.locked(txc, id);
      if (p.status !== 'stopped') throw invalidTransition(ENTITY, p.status, 'resumed');
      // Resuming restarts automatic approval (posting to the ledger): the same right as setting it up.
      if (p.autoApprove && !perms.canApprove) throw forbidden('Only people who may approve invoices can resume a profile that approves its invoices automatically.');
      const nextRun = nextRunFrom(scheduleOf(p), today, fromDbDateOrNull(p.lastRunDate));
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, version, { status: nextRun ? 'active' : 'expired', stoppedAt: null, nextRunDate: nextRun ? toDbDate(nextRun) : null }),
        true,
        ENTITY,
      );
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'recurring_invoice.resumed',
        entityType: 'recurring_invoice',
        entityId: id,
        metadata: { profileName: p.profileName, nextRunDate: nextRun, status: after.status },
      });
      await this.emit(txc, SalesEvents.recurringInvoiceResumed.eventType, after, `resumed:v${String(after.version)}`);
      if (!nextRun) await this.emit(txc, SalesEvents.recurringInvoiceExpired.eventType, after, `expired:v${String(after.version)}`);
      return nextRun;
    });
    if (next === today) await this.generateDue(ctx, id, today, 'user', perms.canApprove);
    return this.get(ctx, id);
  }

  /**
   * "Create due invoices now": makes every occurrence dated today or earlier
   * that has no invoice yet. Refused (422) when nothing is due. When the very
   * first occurrence fails, its error is returned (and recorded on the profile).
   */
  async generate(ctx: ServiceContext, id: string, perms: ProfilePermissions): Promise<{ created: GeneratedInvoice[]; profile: RecurringInvoiceFull }> {
    const today = todayIst();
    const p = await this.get(ctx, id);
    if (p.status === 'stopped') throw businessRule('recurring_stopped', `Recurring invoice "${p.profileName}" is stopped. Resume it to create invoices.`);
    if (p.status !== 'active' || !p.nextRunDate || fromDbDate(p.nextRunDate) > today) {
      throw businessRule('nothing_due', p.nextRunDate ? `No invoice is due yet. The next one is due on ${fromDbDate(p.nextRunDate)}.` : `Recurring invoice "${p.profileName}" has no invoices left to create.`);
    }
    const outcome = await this.generateDue(ctx, id, today, 'user', perms.canApprove);
    if (outcome.created.length === 0) {
      if (outcome.failure instanceof Error) throw outcome.failure;
      if (outcome.failure) throw new Error('Recurring invoice generation failed');
      throw businessRule('nothing_due', 'No invoice is due: they were already created.');
    }
    return { created: outcome.created, profile: await this.get(ctx, id) };
  }

  /**
   * One scheduler pass for an organisation: every active profile with an
   * occurrence due on or before `today` makes its invoices (at most
   * MAX_OCCURRENCES_PER_PASS per profile). Failures are recorded on their
   * profile and retried on the next pass; they never stop the other profiles.
   */
  async generateAllDue(ctx: ServiceContext, today: string): Promise<{ profiles: number; created: number; failed: number }> {
    const ids = await this.repo.dueIds(ctx.db, ctx.organisationId, toDbDate(today));
    let created = 0;
    let failed = 0;
    for (const id of ids) {
      const outcome = await this.generateDue(ctx, id, today, 'system');
      created += outcome.created.length;
      if (outcome.failure) failed += 1;
    }
    return { profiles: ids.length, created, failed };
  }

  /**
   * Makes the invoices of the occurrences due on or before `today`, one
   * transaction per occurrence, then approves each when the profile asks for
   * it (in its own transaction: a failed approval leaves the draft and records
   * why). Stops at the first occurrence that cannot be invoiced. Never throws.
   * `mayApprove`: whether the one asking may approve invoices (the scheduler
   * may). Otherwise an auto-approving profile's invoices stay drafts, with the
   * reason on the profile, for someone who may approve them.
   */
  async generateDue(ctx: ServiceContext, id: string, today: string, by: CreatedBy, mayApprove: boolean = by === 'system'): Promise<GenerationOutcome> {
    const created: GeneratedInvoice[] = [];
    // Each occurrence clears the profile's last error, so a draft left by an
    // earlier occurrence is recorded once the pass is over.
    let leftDraft: string | null = null;
    for (let i = 0; i < MAX_OCCURRENCES_PER_PASS; i++) {
      let step: Awaited<ReturnType<RecurringInvoiceService['makeNext']>>;
      try {
        step = await this.makeNext(ctx, id, today, by);
      } catch (err) {
        await this.recordFailure(ctx, id, failureMessage(err));
        return { created, failure: err };
      }
      if (!step) break;
      if (!step.invoice) continue; // the occurrence had been invoiced already: the profile was only moved on
      let invoice = step.invoice;
      if (step.autoApprove && !mayApprove) {
        leftDraft = `Invoice ${invoice.invoiceNumber} was created as a draft: approving invoices needs the approve permission, so someone who has it must approve this one.`;
      } else if (step.autoApprove) {
        try {
          invoice = await invoiceService.approve(ctx, invoice.id, invoice.version);
        } catch (err) {
          leftDraft = `Invoice ${invoice.invoiceNumber} was created as a draft: ${failureMessage(err)}`;
        }
      }
      created.push({ occurrenceDate: step.occurrenceDate, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, status: invoice.status, total: money(invoice.total) });
    }
    if (leftDraft !== null) await this.recordFailure(ctx, id, leftDraft);
    return { created, failure: null };
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<RecurringInvoiceFull> {
    const p = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!p) throw notFound(ENTITY);
    return p;
  }

  list(ctx: ServiceContext, f: RecurringFilter, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<RecurringInvoiceFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound(ENTITY);
    return this.get(ctx, id);
  }

  /**
   * Invoices the profile's next occurrence if it is due, in one transaction:
   * lock the profile, claim the occurrence's run, make the draft invoice,
   * move the schedule on (expiring the profile after its last occurrence).
   * Returns null when nothing is due.
   */
  private async makeNext(ctx: ServiceContext, id: string, today: string, by: CreatedBy) {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      if (!(await this.repo.lock(tx, ctx.organisationId, id))) return null; // deleted meanwhile
      const p = await this.repo.findWithLines(tx, ctx.organisationId, id);
      if (!p || p.status !== 'active' || !p.nextRunDate) return null;
      const occurrenceDate = fromDbDate(p.nextRunDate);
      if (occurrenceDate > today) return null;
      const occurrence = toDbDate(occurrenceDate);

      const claimed = await this.repo.claimRun(tx, ctx.organisationId, id, occurrence, by);
      const invoice = claimed
        ? await invoiceService.createIn(txc, {
            customerId: p.customerId,
            invoiceDate: occurrenceDate,
            ...(p.paymentTermDays !== null ? { paymentTermDays: p.paymentTermDays } : {}),
            orderNumber: p.orderNumber,
            placeOfSupply: p.placeOfSupply,
            taxInclusive: p.taxInclusive,
            notes: p.notes,
            terms: p.terms,
            lines: p.lines.map((l) => storedLineAsInput(l)),
          })
        : null;
      if (invoice) await this.repo.linkRun(tx, ctx.organisationId, id, occurrence, invoice.id);

      const next = occurrenceAfter(scheduleOf(p), occurrenceDate);
      const status: RecurringProfileStatus = next ? 'active' : 'expired';
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, p.version, {
          lastRunDate: occurrence,
          nextRunDate: next ? toDbDate(next) : null,
          status,
          lastError: null,
          lastErrorAt: null,
        }),
        true,
        ENTITY,
      );
      const after = await this.get(txc, id);
      if (invoice) {
        await auditService.record(tx, ctx.organisationId, ctx.actor, {
          action: 'recurring_invoice.invoice_created',
          entityType: 'recurring_invoice',
          entityId: id,
          metadata: { profileName: p.profileName, occurrenceDate, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, createdBy: by },
        });
        await emitEvent(tx, ctx.organisationId, {
          eventType: SalesEvents.recurringInvoiceCreated.eventType,
          aggregateType: 'recurring_invoice',
          aggregateId: id,
          idempotencyKey: `recurring_invoice:${id}:occurrence:${occurrenceDate}`,
          correlationId: ctx.actor.requestId,
          payload: { ...this.payload(after), occurrenceDate, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, createdBy: by },
        });
      }
      if (status === 'expired') await this.emit(txc, SalesEvents.recurringInvoiceExpired.eventType, after, `expired:v${String(after.version)}`);
      return { occurrenceDate, invoice, autoApprove: p.autoApprove };
    });
  }

  /** Records why an invoice could not be made or approved (its own transaction; never throws). */
  private async recordFailure(ctx: ServiceContext, id: string, message: string): Promise<void> {
    try {
      await inTransaction(ctx.db, async (tx) => {
        if (!(await this.repo.lock(tx, ctx.organisationId, id))) return;
        const p = await this.repo.findWithLines(tx, ctx.organisationId, id);
        if (!p) return;
        await this.repo.update(tx, ctx.organisationId, id, p.version, { lastError: message.slice(0, 1000), lastErrorAt: new Date() });
        await auditService.record(tx, ctx.organisationId, ctx.actor, {
          action: 'recurring_invoice.generation_failed',
          entityType: 'recurring_invoice',
          entityId: id,
          metadata: { profileName: p.profileName, nextRunDate: fromDbDateOrNull(p.nextRunDate), error: message },
        });
      });
    } catch {
      // The next pass tries the occurrence again; nothing else to do here.
    }
  }

  private async prepare(ctx: TxContext, input: RecurringInvoiceCreateInput) {
    const customer = await customerService.requireActive(ctx, input.customerId);
    const doc = await computeSalesDocument(ctx, customer, { placeOfSupply: input.placeOfSupply, taxInclusive: input.taxInclusive, lines: input.lines });
    return {
      header: { ...doc.header, customerId: customer.id, notes: input.notes ?? null, terms: input.terms ?? null },
      lineRows: doc.lineRows,
    };
  }

  private payload(p: RecurringInvoice) {
    return { recurringInvoiceId: p.id, profileName: p.profileName, customerId: p.customerId, status: p.status, nextRunDate: fromDbDateOrNull(p.nextRunDate) };
  }

  private async emit(ctx: TxContext, eventType: string, p: RecurringInvoice, key: string): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'recurring_invoice',
      aggregateId: p.id,
      idempotencyKey: `recurring_invoice:${p.id}:${key}`,
      correlationId: ctx.actor.requestId,
      payload: this.payload(p),
    });
  }
}

export const recurringInvoiceService = new RecurringInvoiceService();
