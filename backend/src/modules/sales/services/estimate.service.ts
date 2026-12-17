import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { EstimateStatus } from '../../../generated/tenant/client.js';
import { customerService } from '../../customers/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { storedLineAsInput } from '../../shared/stored-lines.js';
import { SalesEvents } from '../events/sales.events.js';
import { EstimateRepository, type EstimateFull, type OrderFilter } from '../repositories/order.repository.js';
import type { EstimateCreateInput, EstimateUpdateInput } from '../validators/order.schema.js';
import { invoiceService } from './invoice.service.js';
import { computeSalesDocument } from './sales-document.js';
import { salesOrderService } from './sales-order.service.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';

registerUniqueConstraint('estimates_number_key', 'An estimate with this number already exists.', 'estimateNumber');

const EDITABLE: readonly EstimateStatus[] = ['draft', 'sent'];

/**
 * Module 3 — estimates (quotations). Nothing is posted. Lifecycle:
 *   draft → sent → accepted | declined;  draft/sent/accepted → converted
 * Converting creates a draft invoice or sales order with the same customer,
 * lines and prices (tax recomputed); deleting that draft makes the estimate
 * accepted again.
 */
export class EstimateService {
  constructor(private readonly repo = new EstimateRepository()) {}

  async create(ctx: ServiceContext, input: EstimateCreateInput): Promise<EstimateFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input);
      const estimateNumber = input.estimateNumber ?? (await settingsService.nextNumber(txc, 'estimate'));
      const e = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, estimateNumber, status: 'draft' }, prepared.lineRows(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'estimate.created', entityType: 'estimate', entityId: e.id, metadata: { estimateNumber, total: money(e.total) } });
      return e;
    });
  }

  async update(ctx: ServiceContext, id: string, input: EstimateUpdateInput): Promise<EstimateFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (!EDITABLE.includes(before.status)) throw invalidTransition('Estimate', before.status, 'edited (only draft and sent estimates can be edited)');
      const merged: EstimateCreateInput = {
        customerId: input.customerId ?? before.customerId,
        estimateDate: input.estimateDate ?? fromDbDate(before.estimateDate),
        expiryDate: input.expiryDate === undefined ? (before.expiryDate ? fromDbDate(before.expiryDate) : null) : input.expiryDate,
        reference: input.reference === undefined ? before.reference : input.reference,
        placeOfSupply: input.placeOfSupply ?? (input.customerId ? undefined : before.placeOfSupply),
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        terms: input.terms === undefined ? before.terms : input.terms,
        lines: input.lines ?? before.lines.map((l) => storedLineAsInput(l)),
      };
      const prepared = await this.prepare(txc, merged);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, ...(input.estimateNumber ? { estimateNumber: input.estimateNumber } : {}) }), true, 'Estimate');
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'estimate.updated', entityType: 'estimate', entityId: id, changes: { total: { from: money(before.total), to: money(after.total) } } });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const e = await this.locked({ ...ctx, db: tx }, id);
      if (e.status === 'converted') throw invalidTransition('Estimate', e.status, 'deleted (it was converted)');
      // Void invoices / orders made from it keep pointing at it (their history), so it stays.
      const linked = (await tx.invoice.count({ where: { organisationId: ctx.organisationId, estimateId: id } })) + (await tx.salesOrder.count({ where: { organisationId: ctx.organisationId, estimateId: id } }));
      if (linked > 0) throw businessRule('estimate_has_documents', `Estimate ${e.estimateNumber} has invoices or sales orders made from it (void ones included); it cannot be deleted.`);
      if (!(await this.repo.delete(tx, ctx.organisationId, id))) throw invalidTransition('Estimate', e.status, 'deleted (it was converted)');
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'estimate', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'estimate.deleted', entityType: 'estimate', entityId: id, metadata: { estimateNumber: e.estimateNumber } });
    });
  }

  /** Records that the estimate was sent (delivery itself is outside this service). */
  markSent(ctx: ServiceContext, id: string, version: number): Promise<EstimateFull> {
    return this.transition(ctx, id, version, ['draft'], 'sent', { sentAt: new Date() });
  }

  accept(ctx: ServiceContext, id: string, version: number): Promise<EstimateFull> {
    return this.transition(ctx, id, version, ['draft', 'sent'], 'accepted', { acceptedAt: new Date(), declinedAt: null });
  }

  decline(ctx: ServiceContext, id: string, version: number): Promise<EstimateFull> {
    return this.transition(ctx, id, version, ['draft', 'sent', 'accepted'], 'declined', { declinedAt: new Date(), acceptedAt: null });
  }

  /** Creates a draft invoice or sales order from the estimate; returns the new document's id. */
  async convert(ctx: ServiceContext, id: string, input: { to: 'invoice' | 'sales_order'; date?: string | undefined }): Promise<{ estimate: EstimateFull; documentId: string; documentNumber: string }> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const e = await this.locked(txc, id);
      if (!['draft', 'sent', 'accepted'].includes(e.status)) throw invalidTransition('Estimate', e.status, 'converted');
      if (e.expiryDate && (input.date ?? todayIst()) > fromDbDate(e.expiryDate) && e.status !== 'accepted') {
        throw businessRule('estimate_expired', `The estimate expired on ${fromDbDate(e.expiryDate)}; mark it accepted first if the customer accepted it in time.`);
      }
      const common = {
        customerId: e.customerId,
        placeOfSupply: e.placeOfSupply,
        taxInclusive: e.taxInclusive,
        notes: e.notes,
        terms: e.terms,
        lines: e.lines.map((l) => storedLineAsInput(l)),
      };
      let documentId: string;
      let documentNumber: string;
      if (input.to === 'invoice') {
        const inv = await invoiceService.createIn(txc, { ...common, invoiceDate: input.date, orderNumber: e.reference }, { estimateId: e.id });
        documentId = inv.id;
        documentNumber = inv.invoiceNumber;
      } else {
        const so = await salesOrderService.createIn(txc, { ...common, orderDate: input.date, reference: e.reference }, { estimateId: e.id });
        documentId = so.id;
        documentNumber = so.salesOrderNumber;
      }
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, e.version, { status: 'converted', convertedAt: new Date(), acceptedAt: e.acceptedAt ?? new Date() }), true, 'Estimate');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'estimate.converted', entityType: 'estimate', entityId: id, metadata: { to: input.to, documentId, documentNumber } });
      await this.emit(txc, SalesEvents.estimateConverted.eventType, after, `estimate:${id}:converted:v${String(after.version)}`, { to: input.to, documentId });
      return { estimate: after, documentId, documentNumber };
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<EstimateFull> {
    const e = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!e) throw notFound('Estimate');
    return e;
  }

  list(ctx: ServiceContext, f: OrderFilter<EstimateStatus>, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<EstimateFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Estimate');
    return this.get(ctx, id);
  }

  private async transition(ctx: ServiceContext, id: string, version: number, from: readonly EstimateStatus[], to: EstimateStatus, data: Record<string, Date | null>): Promise<EstimateFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const e = await this.locked(txc, id);
      if (!from.includes(e.status)) throw invalidTransition('Estimate', e.status, to);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: to, ...data }), true, 'Estimate');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: `estimate.${to}`, entityType: 'estimate', entityId: id });
      const eventType = to === 'accepted' ? SalesEvents.estimateAccepted.eventType : to === 'declined' ? SalesEvents.estimateDeclined.eventType : null;
      if (eventType) await this.emit(txc, eventType, after, `estimate:${id}:${to}:v${String(after.version)}`);
      return after;
    });
  }

  private async prepare(ctx: TxContext, input: EstimateCreateInput) {
    const customer = await customerService.requireActive(ctx, input.customerId);
    const estimateDate = input.estimateDate ?? todayIst();
    if (input.expiryDate && input.expiryDate < estimateDate) throw businessRule('invalid_date', 'The expiry date cannot be before the estimate date.');
    const doc = await computeSalesDocument(ctx, customer, { placeOfSupply: input.placeOfSupply, taxInclusive: input.taxInclusive, lines: input.lines });
    return {
      header: {
        ...doc.header,
        customerId: customer.id,
        estimateDate: toDbDate(estimateDate),
        expiryDate: input.expiryDate ? toDbDate(input.expiryDate) : null,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        terms: input.terms ?? null,
      },
      lineRows: doc.lineRows,
    };
  }

  private async emit(ctx: TxContext, eventType: string, e: EstimateFull, key: string, extra: Record<string, string> = {}): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'estimate',
      aggregateId: e.id,
      idempotencyKey: key,
      correlationId: ctx.actor.requestId,
      payload: { estimateId: e.id, estimateNumber: e.estimateNumber, customerId: e.customerId, total: money(e.total), status: e.status, ...extra },
    });
  }
}

export const estimateService = new EstimateService();
