import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import { customerService } from '../../customers/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';
import { storedLineAsInput } from '../../shared/stored-lines.js';
import { isEditable, isInvoiced, isReleasable } from '../domain/delivery-challan.js';
import { SalesEvents } from '../events/sales.events.js';
import { DeliveryChallanRepository, type ChallanFilter, type DeliveryChallanFull } from '../repositories/delivery-challan.repository.js';
import type { InvoiceFull } from '../repositories/invoice.repository.js';
import type { DeliveryChallanCreateInput, DeliveryChallanUpdateInput } from '../validators/delivery-challan.schema.js';
import { invoiceService } from './invoice.service.js';
import { computeSalesDocument } from './sales-document.js';

registerUniqueConstraint('delivery_challans_number_key', 'A delivery challan with this number already exists.', 'challanNumber');

const ENTITY = 'Delivery challan';

/**
 * Module 3 — delivery challans: goods sent to a customer without a sale (job
 * work, supply on approval, liquid gas, …). Nothing is ever posted to the
 * ledger; amounts and GST are computed exactly as for a sales order so the
 * challan can carry them and become an invoice later.
 *
 *   draft → open → delivered;  open | delivered → returned | void (not while invoiced)
 *   delivered | returned (not invoiced) → open ("Convert to Open")
 *   open | delivered (not invoiced) → a draft invoice, made in the same transaction
 *
 * "Invoiced" is derived from the linked invoice (see domain/delivery-challan).
 */
export class DeliveryChallanService {
  constructor(private readonly repo = new DeliveryChallanRepository()) {}

  async create(ctx: ServiceContext, input: DeliveryChallanCreateInput): Promise<DeliveryChallanFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input);
      const challanNumber = input.challanNumber ?? (await settingsService.nextNumber(txc, 'delivery_challan'));
      const dc = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, challanNumber, status: 'draft' }, prepared.lineRows(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'delivery_challan.created',
        entityType: 'delivery_challan',
        entityId: dc.id,
        metadata: { challanNumber, challanType: dc.challanType, total: money(dc.total) },
      });
      return dc;
    });
  }

  /** Edits a draft, or an open / delivered challan that no live invoice refers to. */
  async update(ctx: ServiceContext, id: string, input: DeliveryChallanUpdateInput): Promise<DeliveryChallanFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft' && before.status !== 'open' && before.status !== 'delivered') throw invalidTransition(ENTITY, before.status, 'edited');
      if (!isEditable(before.status, isInvoiced(before.invoice))) {
        throw businessRule('challan_invoiced', `Delivery challan ${before.challanNumber} is invoiced on ${before.invoice?.invoiceNumber ?? 'an invoice'}; void or delete that invoice to change it.`);
      }
      const merged: DeliveryChallanCreateInput = {
        customerId: input.customerId ?? before.customerId,
        challanDate: input.challanDate ?? fromDbDate(before.challanDate),
        challanType: input.challanType ?? before.challanType,
        reference: input.reference === undefined ? before.reference : input.reference,
        placeOfSupply: input.placeOfSupply ?? (input.customerId ? undefined : before.placeOfSupply),
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        terms: input.terms === undefined ? before.terms : input.terms,
        lines: input.lines ?? before.lines.map((l) => storedLineAsInput(l)),
      };
      const prepared = await this.prepare(txc, merged);
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, ...(input.challanNumber ? { challanNumber: input.challanNumber } : {}) }),
        true,
        ENTITY,
      );
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'delivery_challan.updated',
        entityType: 'delivery_challan',
        entityId: id,
        changes: {
          total: { from: money(before.total), to: money(after.total) },
          ...(before.customerId !== after.customerId ? { customerId: { from: before.customerId, to: after.customerId } } : {}),
          ...(before.challanType !== after.challanType ? { challanType: { from: before.challanType, to: after.challanType } } : {}),
        },
      });
      return after;
    });
  }

  /** Deletes a draft (other challans are voided instead). */
  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const dc = await this.locked({ ...ctx, db: tx }, id);
      if (!(await this.repo.delete(tx, ctx.organisationId, id))) throw invalidTransition(ENTITY, dc.status, 'deleted (only drafts can be deleted; void it instead)');
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'delivery_challan.deleted', entityType: 'delivery_challan', entityId: id, metadata: { challanNumber: dc.challanNumber } });
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'delivery_challan', id);
    });
  }

  /** "Mark as open": the goods are on their way (draft → open). */
  async issue(ctx: ServiceContext, id: string, version: number): Promise<DeliveryChallanFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const dc = await this.locked(txc, id);
      if (dc.status !== 'draft') throw invalidTransition(ENTITY, dc.status, 'open');
      await customerService.requireActive(txc, dc.customerId);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'open', issuedAt: new Date() }), true, ENTITY);
      return this.transitioned(txc, id, 'delivery_challan.issued', SalesEvents.deliveryChallanIssued.eventType);
    });
  }

  /** The customer received the goods (open → delivered). */
  async deliver(ctx: ServiceContext, id: string, version: number): Promise<DeliveryChallanFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const dc = await this.locked(txc, id);
      if (dc.status !== 'open') throw invalidTransition(ENTITY, dc.status, 'delivered');
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'delivered', deliveredAt: new Date() }), true, ENTITY);
      return this.transitioned(txc, id, 'delivery_challan.delivered', SalesEvents.deliveryChallanDelivered.eventType);
    });
  }

  /** The goods came back (job work done, goods on approval not kept …). Refused while invoiced. */
  async markReturned(ctx: ServiceContext, id: string, version: number): Promise<DeliveryChallanFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const dc = await this.locked(txc, id);
      if (dc.status !== 'open' && dc.status !== 'delivered') throw invalidTransition(ENTITY, dc.status, 'returned');
      this.assertNotInvoiced(dc, 'returned');
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'returned', returnedAt: new Date() }), true, ENTITY);
      return this.transitioned(txc, id, 'delivery_challan.returned', SalesEvents.deliveryChallanReturned.eventType);
    });
  }

  /** Zoho's "Convert to Open": a delivered or returned challan that is not invoiced goes back to open. */
  async reopen(ctx: ServiceContext, id: string, version: number): Promise<DeliveryChallanFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const dc = await this.locked(txc, id);
      if (dc.status !== 'delivered' && dc.status !== 'returned') throw invalidTransition(ENTITY, dc.status, 'open');
      if (isInvoiced(dc.invoice)) {
        throw businessRule('challan_invoiced', `Delivery challan ${dc.challanNumber} is invoiced on ${dc.invoice?.invoiceNumber ?? 'an invoice'} and cannot be reopened. Void or delete that invoice first.`);
      }
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'open', deliveredAt: null, returnedAt: null }), true, ENTITY);
      return this.transitioned(txc, id, 'delivery_challan.reopened', SalesEvents.deliveryChallanReopened.eventType, { from: dc.status });
    });
  }

  /** Voids an open or delivered challan that is not invoiced (drafts are deleted instead). */
  async void(ctx: ServiceContext, id: string, input: { version: number; reason: string }): Promise<DeliveryChallanFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const dc = await this.locked(txc, id);
      if (dc.status !== 'open' && dc.status !== 'delivered') throw invalidTransition(ENTITY, dc.status, dc.status === 'draft' ? 'void (delete the draft instead)' : 'void');
      this.assertNotInvoiced(dc, 'voided');
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { status: 'void', voidedAt: new Date(), voidReason: input.reason }), true, ENTITY);
      return this.transitioned(txc, id, 'delivery_challan.voided', SalesEvents.deliveryChallanVoided.eventType, { reason: input.reason });
    });
  }

  /**
   * Converts an open or delivered challan into a draft invoice with the same
   * customer, lines and prices (tax recomputed on the invoice), and links it —
   * all in one transaction.
   */
  async createInvoice(ctx: ServiceContext, id: string, input: { invoiceDate?: string | undefined }): Promise<InvoiceFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const dc = await this.locked(txc, id);
      if (dc.status !== 'open' && dc.status !== 'delivered') {
        throw businessRule('challan_not_open', `Delivery challan ${dc.challanNumber} is ${dc.status}; only open or delivered challans are invoiced.`);
      }
      this.assertNotInvoiced(dc, 'invoiced again');
      const invoice = await invoiceService.createIn(txc, {
        customerId: dc.customerId,
        invoiceDate: input.invoiceDate,
        orderNumber: dc.reference ?? dc.challanNumber,
        placeOfSupply: dc.placeOfSupply,
        taxInclusive: dc.taxInclusive,
        notes: dc.notes,
        terms: dc.terms,
        lines: dc.lines.map((l) => storedLineAsInput(l)),
      });
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, dc.version, { invoiceId: invoice.id }), true, ENTITY);
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'delivery_challan.invoiced',
        entityType: 'delivery_challan',
        entityId: id,
        metadata: { challanNumber: dc.challanNumber, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber },
      });
      await emitEvent(tx, ctx.organisationId, {
        eventType: SalesEvents.deliveryChallanInvoiced.eventType,
        aggregateType: 'delivery_challan',
        aggregateId: id,
        idempotencyKey: `delivery_challan:${id}:invoiced:${invoice.id}`,
        correlationId: ctx.actor.requestId,
        payload: { ...this.payload(after), invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber },
      });
      return invoice;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<DeliveryChallanFull> {
    const dc = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!dc) throw notFound(ENTITY);
    return dc;
  }

  list(ctx: ServiceContext, f: ChallanFilter, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<DeliveryChallanFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound(ENTITY);
    return this.get(ctx, id);
  }

  private assertNotInvoiced(dc: DeliveryChallanFull, what: string): void {
    if (isReleasable(dc.status, isInvoiced(dc.invoice))) return;
    throw businessRule('challan_invoiced', `Delivery challan ${dc.challanNumber} is invoiced on ${dc.invoice?.invoiceNumber ?? 'an invoice'} and cannot be ${what}. Void or delete that invoice first.`);
  }

  private async prepare(ctx: TxContext, input: DeliveryChallanCreateInput) {
    const customer = await customerService.requireActive(ctx, input.customerId);
    const doc = await computeSalesDocument(ctx, customer, { placeOfSupply: input.placeOfSupply, taxInclusive: input.taxInclusive, lines: input.lines });
    return {
      header: {
        ...doc.header,
        customerId: customer.id,
        challanDate: toDbDate(input.challanDate ?? todayIst()),
        challanType: input.challanType,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        terms: input.terms ?? null,
      },
      lineRows: doc.lineRows,
    };
  }

  /** Audit record and outbox event of a status change, after the row was updated. */
  private async transitioned(ctx: TxContext, id: string, action: string, eventType: string, metadata?: Record<string, unknown>): Promise<DeliveryChallanFull> {
    const after = await this.get(ctx, id);
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action, entityType: 'delivery_challan', entityId: id, metadata: { challanNumber: after.challanNumber, ...metadata } });
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'delivery_challan',
      aggregateId: id,
      idempotencyKey: `delivery_challan:${id}:${after.status}:v${String(after.version)}`,
      correlationId: ctx.actor.requestId,
      payload: this.payload(after),
    });
    return after;
  }

  private payload(dc: DeliveryChallanFull) {
    return { deliveryChallanId: dc.id, challanNumber: dc.challanNumber, customerId: dc.customerId, challanType: dc.challanType, total: money(dc.total), status: dc.status };
  }
}

export const deliveryChallanService = new DeliveryChallanService();
