import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { SalesOrderStatus } from '../../../generated/tenant/client.js';
import { customerService } from '../../customers/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { remainingOrderLineInput, storedLineAsInput } from '../../shared/stored-lines.js';
import { SalesEvents } from '../events/sales.events.js';
import type { InvoiceFull } from '../repositories/invoice.repository.js';
import { SalesOrderRepository, type OrderFilter, type SalesOrderFull } from '../repositories/order.repository.js';
import type { SalesOrderCreateInput, SalesOrderUpdateInput } from '../validators/order.schema.js';
import { invoiceService } from './invoice.service.js';
import { releaseEstimate, salesOrderQuantities, type OrderLineQuantities } from './order-links.js';
import { computeSalesDocument } from './sales-document.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';

registerUniqueConstraint('sales_orders_number_key', 'A sales order with this number already exists.', 'salesOrderNumber');

export interface SalesOrderView {
  order: SalesOrderFull;
  quantities: OrderLineQuantities[];
}

/**
 * Module 3 — sales orders. Nothing is posted: the order records what the
 * customer committed to buy; invoices against it post the sale.
 *
 *   draft → confirmed → closed (fully invoiced: automatic; or by hand)
 *   confirmed (no invoices that are not void) → void;  drafts are deleted instead
 *
 * Invoices bill confirmed orders line by line (partial invoicing allowed);
 * no line is ever invoiced beyond its ordered quantity — see order-links.
 */
export class SalesOrderService {
  constructor(private readonly repo = new SalesOrderRepository()) {}

  async create(ctx: ServiceContext, input: SalesOrderCreateInput): Promise<SalesOrderFull> {
    return inTransaction(ctx.db, (tx) => this.createIn({ ...ctx, db: tx }, input));
  }

  /** Creates a draft inside the caller's transaction (estimate conversion). */
  async createIn(ctx: TxContext, input: SalesOrderCreateInput, origin: { estimateId?: string } = {}): Promise<SalesOrderFull> {
    const prepared = await this.prepare(ctx, input);
    const salesOrderNumber = input.salesOrderNumber ?? (await settingsService.nextNumber(ctx, 'sales_order'));
    const so = await this.repo.create(
      ctx.db,
      { ...prepared.header, organisationId: ctx.organisationId, salesOrderNumber, status: 'draft', estimateId: origin.estimateId ?? null },
      prepared.lineRows(ctx.organisationId),
    );
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, {
      action: 'sales_order.created',
      entityType: 'sales_order',
      entityId: so.id,
      metadata: { salesOrderNumber, total: money(so.total), ...(origin.estimateId ? { estimateId: origin.estimateId } : {}) },
    });
    return so;
  }

  /**
   * Edits a draft, or a confirmed order no invoice refers to yet (once an
   * invoice bills its lines, the lines are fixed; close it and raise another).
   */
  async update(ctx: ServiceContext, id: string, input: SalesOrderUpdateInput): Promise<SalesOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft' && before.status !== 'confirmed') throw invalidTransition('Sales order', before.status, 'edited');
      if (before.status === 'confirmed' && (await tx.invoice.count({ where: { organisationId: ctx.organisationId, salesOrderId: id } })) > 0) {
        throw businessRule('order_invoiced', `Sales order ${before.salesOrderNumber} has invoices; its lines can no longer change.`);
      }
      const merged: SalesOrderCreateInput = {
        customerId: input.customerId ?? before.customerId,
        orderDate: input.orderDate ?? fromDbDate(before.orderDate),
        expectedShipmentDate: input.expectedShipmentDate === undefined ? (before.expectedShipmentDate ? fromDbDate(before.expectedShipmentDate) : null) : input.expectedShipmentDate,
        reference: input.reference === undefined ? before.reference : input.reference,
        placeOfSupply: input.placeOfSupply ?? (input.customerId ? undefined : before.placeOfSupply),
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        terms: input.terms === undefined ? before.terms : input.terms,
        lines: input.lines ?? before.lines.map((l) => storedLineAsInput(l)),
      };
      const prepared = await this.prepare(txc, merged);
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, ...(input.salesOrderNumber ? { salesOrderNumber: input.salesOrderNumber } : {}) }),
        true,
        'Sales order',
      );
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'sales_order.updated', entityType: 'sales_order', entityId: id, changes: { total: { from: money(before.total), to: money(after.total) } } });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const so = await this.locked({ ...ctx, db: tx }, id);
      if (!(await this.repo.delete(tx, ctx.organisationId, id))) throw invalidTransition('Sales order', so.status, 'deleted (only drafts can be deleted; void it instead)');
      if (so.estimateId) await releaseEstimate(tx, ctx.organisationId, so.estimateId);
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'sales_order', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'sales_order.deleted', entityType: 'sales_order', entityId: id, metadata: { salesOrderNumber: so.salesOrderNumber } });
    });
  }

  async confirm(ctx: ServiceContext, id: string, version: number): Promise<SalesOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const so = await this.locked(txc, id);
      if (so.status !== 'draft') throw invalidTransition('Sales order', so.status, 'confirmed');
      await customerService.requireActive(txc, so.customerId);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'confirmed', confirmedAt: new Date() }), true, 'Sales order');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'sales_order.confirmed', entityType: 'sales_order', entityId: id });
      await this.emit(txc, SalesEvents.salesOrderConfirmed.eventType, after);
      return after;
    });
  }

  /**
   * Creates a draft invoice for everything not yet on an invoice (drafts
   * included), line by line, linked to the order.
   */
  async createInvoice(ctx: ServiceContext, id: string, input: { invoiceDate?: string | undefined }): Promise<InvoiceFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const so = await this.locked(txc, id);
      if (so.status !== 'confirmed') throw businessRule('sales_order_not_open', `Sales order ${so.salesOrderNumber} is ${so.status}; only confirmed orders are invoiced.`);
      const quantities = new Map((await salesOrderQuantities(tx, ctx.organisationId, id)).map((q) => [q.lineId, q]));
      const lines = so.lines.flatMap((l) => {
        const q = quantities.get(l.id);
        const left = q ? q.ordered.minus(q.committed) : null;
        return q && left?.gt(0) ? [{ ...remainingOrderLineInput(l, left, q.discountUsed), salesOrderLineId: l.id }] : [];
      });
      if (lines.length === 0) throw businessRule('order_fully_invoiced', `Every line of sales order ${so.salesOrderNumber} is already on an invoice.`);
      return invoiceService.createIn(txc, {
        customerId: so.customerId,
        invoiceDate: input.invoiceDate,
        orderNumber: so.reference ?? so.salesOrderNumber,
        placeOfSupply: so.placeOfSupply,
        taxInclusive: so.taxInclusive,
        notes: so.notes,
        terms: so.terms,
        lines,
      });
    });
  }

  /** Closes a confirmed order by hand (nothing more will be invoiced against it). */
  async close(ctx: ServiceContext, id: string, version: number): Promise<SalesOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const so = await this.locked(txc, id);
      if (so.status !== 'confirmed') throw invalidTransition('Sales order', so.status, 'closed');
      if ((await tx.invoice.count({ where: { organisationId: ctx.organisationId, salesOrderId: id, status: 'draft' } })) > 0) {
        throw businessRule('order_has_draft_invoices', `Sales order ${so.salesOrderNumber} has draft invoices; approve or delete them first.`);
      }
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'closed', autoClosed: false, closedAt: new Date() }), true, 'Sales order');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'sales_order.closed', entityType: 'sales_order', entityId: id });
      await this.emit(txc, SalesEvents.salesOrderClosed.eventType, after, { automatic: false });
      return after;
    });
  }

  /** Reopens an order that was closed by hand, or closed itself but has quantities left (after a void). */
  async reopen(ctx: ServiceContext, id: string, version: number): Promise<SalesOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const so = await this.locked(txc, id);
      if (so.status !== 'closed') throw invalidTransition('Sales order', so.status, 'reopened');
      const quantities = await salesOrderQuantities(tx, ctx.organisationId, id);
      if (quantities.every((q) => q.billed.gte(q.ordered))) throw businessRule('order_fully_invoiced', `Every line of sales order ${so.salesOrderNumber} is invoiced; there is nothing to reopen it for.`);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'confirmed', autoClosed: false, closedAt: null }), true, 'Sales order');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'sales_order.reopened', entityType: 'sales_order', entityId: id });
      await this.emit(txc, SalesEvents.salesOrderReopened.eventType, after, { automatic: false });
      return after;
    });
  }

  /** Voids a confirmed order that no invoice (other than void ones) refers to (drafts are deleted instead). */
  async void(ctx: ServiceContext, id: string, input: { version: number; reason: string }): Promise<SalesOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const so = await this.locked(txc, id);
      if (so.status !== 'confirmed') throw invalidTransition('Sales order', so.status, so.status === 'draft' ? 'void (delete the draft instead)' : 'void');
      if ((await tx.invoice.count({ where: { organisationId: ctx.organisationId, salesOrderId: id, status: { not: 'void' } } })) > 0) {
        throw businessRule('order_invoiced', `Sales order ${so.salesOrderNumber} has invoices; void or delete them first.`);
      }
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { status: 'void', voidedAt: new Date(), voidReason: input.reason }), true, 'Sales order');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'sales_order.voided', entityType: 'sales_order', entityId: id, metadata: { reason: input.reason } });
      await this.emit(txc, SalesEvents.salesOrderVoided.eventType, after);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<SalesOrderFull> {
    const so = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!so) throw notFound('Sales order');
    return so;
  }

  /** The order with per-line ordered / on-invoice / invoiced quantities. */
  async view(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<SalesOrderView> {
    const order = await this.get(ctx, id);
    return { order, quantities: await salesOrderQuantities(ctx.db, ctx.organisationId, id) };
  }

  list(ctx: ServiceContext, f: OrderFilter<SalesOrderStatus>, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<SalesOrderFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Sales order');
    return this.get(ctx, id);
  }

  private async prepare(ctx: TxContext, input: SalesOrderCreateInput) {
    const customer = await customerService.requireActive(ctx, input.customerId);
    const orderDate = input.orderDate ?? todayIst();
    if (input.expectedShipmentDate && input.expectedShipmentDate < orderDate) throw businessRule('invalid_date', 'The expected shipment date cannot be before the order date.');
    const doc = await computeSalesDocument(ctx, customer, { placeOfSupply: input.placeOfSupply, taxInclusive: input.taxInclusive, lines: input.lines });
    return {
      header: {
        ...doc.header,
        customerId: customer.id,
        orderDate: toDbDate(orderDate),
        expectedShipmentDate: input.expectedShipmentDate ? toDbDate(input.expectedShipmentDate) : null,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        terms: input.terms ?? null,
      },
      lineRows: doc.lineRows,
    };
  }

  private async emit(ctx: TxContext, eventType: string, so: SalesOrderFull, extra: Record<string, boolean> = {}): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'sales_order',
      aggregateId: so.id,
      idempotencyKey: `sales_order:${so.id}:${so.status}:v${String(so.version)}`,
      correlationId: ctx.actor.requestId,
      payload: { salesOrderId: so.id, salesOrderNumber: so.salesOrderNumber, customerId: so.customerId, total: money(so.total), status: so.status, ...extra },
    });
  }
}

export const salesOrderService = new SalesOrderService();
