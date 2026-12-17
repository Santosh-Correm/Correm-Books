import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import type { OrderLineQuantities } from '../../shared/order-quantities.js';
import { remainingOrderLineInput, storedLineAsInput } from '../../shared/stored-lines.js';
import { vendorService } from '../../vendors/index.js';
import { PurchaseEvents } from '../events/purchases.events.js';
import type { BillFull } from '../repositories/bill.repository.js';
import { PurchaseOrderRepository, type PurchaseOrderFilter, type PurchaseOrderFull } from '../repositories/purchase-order.repository.js';
import type { PurchaseOrderCreateInput, PurchaseOrderUpdateInput } from '../validators/purchase-order.schema.js';
import { billService } from './bill.service.js';
import { purchaseOrderQuantities } from './order-links.js';
import { computePurchaseDocument } from './purchase-document.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';

registerUniqueConstraint('purchase_orders_number_key', 'A purchase order with this number already exists.', 'purchaseOrderNumber');

export interface PurchaseOrderView {
  order: PurchaseOrderFull;
  quantities: OrderLineQuantities[];
}

/**
 * Module 4 — purchase orders. Nothing is posted: the order records what was
 * ordered from the vendor; bills against it post the purchase.
 *
 *   draft → issued → closed (fully billed: automatic; or by hand)
 *   issued (no bills that are not void) → void (cancelled);  drafts are deleted instead
 *
 * Bills bill issued orders line by line (partial billing allowed); no line is
 * billed beyond its ordered quantity — see order-links.
 */
export class PurchaseOrderService {
  constructor(private readonly repo = new PurchaseOrderRepository()) {}

  async create(ctx: ServiceContext, input: PurchaseOrderCreateInput): Promise<PurchaseOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input);
      const purchaseOrderNumber = input.purchaseOrderNumber ?? (await settingsService.nextNumber(txc, 'purchase_order'));
      const po = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, purchaseOrderNumber, status: 'draft' }, prepared.lineRows(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_order.created', entityType: 'purchase_order', entityId: po.id, metadata: { purchaseOrderNumber, total: money(po.total) } });
      return po;
    });
  }

  /** Edits a draft, or an issued order no bill refers to yet. */
  async update(ctx: ServiceContext, id: string, input: PurchaseOrderUpdateInput): Promise<PurchaseOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft' && before.status !== 'issued') throw invalidTransition('Purchase order', before.status, 'edited');
      if (before.status === 'issued' && (await tx.bill.count({ where: { organisationId: ctx.organisationId, purchaseOrderId: id } })) > 0) {
        throw businessRule('order_billed', `Purchase order ${before.purchaseOrderNumber} has bills; its lines can no longer change.`);
      }
      const merged: PurchaseOrderCreateInput = {
        vendorId: input.vendorId ?? before.vendorId,
        orderDate: input.orderDate ?? fromDbDate(before.orderDate),
        expectedDeliveryDate: input.expectedDeliveryDate === undefined ? (before.expectedDeliveryDate ? fromDbDate(before.expectedDeliveryDate) : null) : input.expectedDeliveryDate,
        reference: input.reference === undefined ? before.reference : input.reference,
        sourceOfSupply: input.sourceOfSupply ?? (input.vendorId ? undefined : before.sourceOfSupply),
        reverseCharge: input.reverseCharge ?? before.reverseCharge,
        taxInclusive: input.taxInclusive ?? before.taxInclusive,
        notes: input.notes === undefined ? before.notes : input.notes,
        lines: input.lines ?? before.lines.map((l) => storedLineAsInput(l)),
      };
      const prepared = await this.prepare(txc, merged);
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, ...(input.purchaseOrderNumber ? { purchaseOrderNumber: input.purchaseOrderNumber } : {}) }),
        true,
        'Purchase order',
      );
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lineRows(ctx.organisationId));
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_order.updated', entityType: 'purchase_order', entityId: id, changes: { total: { from: money(before.total), to: money(after.total) } } });
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const po = await this.locked({ ...ctx, db: tx }, id);
      if (!(await this.repo.delete(tx, ctx.organisationId, id))) throw invalidTransition('Purchase order', po.status, 'deleted (only drafts can be deleted; void it instead)');
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'purchase_order', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_order.deleted', entityType: 'purchase_order', entityId: id, metadata: { purchaseOrderNumber: po.purchaseOrderNumber } });
    });
  }

  /** Marks the order as issued to the vendor (sending it is outside this service). */
  async issue(ctx: ServiceContext, id: string, version: number): Promise<PurchaseOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const po = await this.locked(txc, id);
      if (po.status !== 'draft') throw invalidTransition('Purchase order', po.status, 'issued');
      await vendorService.requireActive(txc, po.vendorId);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'issued', issuedAt: new Date() }), true, 'Purchase order');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_order.issued', entityType: 'purchase_order', entityId: id });
      await this.emit(txc, PurchaseEvents.purchaseOrderIssued.eventType, after);
      return after;
    });
  }

  /** Creates a draft bill for everything not yet on a bill (drafts included), linked to the order. */
  async createBill(ctx: ServiceContext, id: string, input: { billNumber: string; billDate?: string | undefined }): Promise<BillFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const po = await this.locked(txc, id);
      if (po.status !== 'issued') throw businessRule('purchase_order_not_open', `Purchase order ${po.purchaseOrderNumber} is ${po.status}; only issued orders are billed.`);
      const quantities = new Map((await purchaseOrderQuantities(tx, ctx.organisationId, id)).map((q) => [q.lineId, q]));
      const lines = po.lines.flatMap((l) => {
        const q = quantities.get(l.id);
        const left = q ? q.ordered.minus(q.committed) : null;
        return q && left?.gt(0) ? [{ ...remainingOrderLineInput(l, left, q.discountUsed), purchaseOrderLineId: l.id }] : [];
      });
      if (lines.length === 0) throw businessRule('order_fully_billed', `Every line of purchase order ${po.purchaseOrderNumber} is already on a bill.`);
      return billService.createIn(txc, {
        vendorId: po.vendorId,
        billNumber: input.billNumber,
        billDate: input.billDate,
        orderNumber: po.purchaseOrderNumber,
        sourceOfSupply: po.sourceOfSupply,
        reverseCharge: po.reverseCharge,
        taxInclusive: po.taxInclusive,
        notes: po.notes,
        lines,
      });
    });
  }

  /** Closes an issued order by hand (nothing more will be billed against it). */
  async close(ctx: ServiceContext, id: string, version: number): Promise<PurchaseOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const po = await this.locked(txc, id);
      if (po.status !== 'issued') throw invalidTransition('Purchase order', po.status, 'closed');
      if ((await tx.bill.count({ where: { organisationId: ctx.organisationId, purchaseOrderId: id, status: 'draft' } })) > 0) {
        throw businessRule('order_has_draft_bills', `Purchase order ${po.purchaseOrderNumber} has draft bills; approve or delete them first.`);
      }
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'closed', autoClosed: false, closedAt: new Date() }), true, 'Purchase order');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_order.closed', entityType: 'purchase_order', entityId: id });
      await this.emit(txc, PurchaseEvents.purchaseOrderClosed.eventType, after, { automatic: false });
      return after;
    });
  }

  async reopen(ctx: ServiceContext, id: string, version: number): Promise<PurchaseOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const po = await this.locked(txc, id);
      if (po.status !== 'closed') throw invalidTransition('Purchase order', po.status, 'reopened');
      const quantities = await purchaseOrderQuantities(tx, ctx.organisationId, id);
      if (quantities.every((q) => q.billed.gte(q.ordered))) throw businessRule('order_fully_billed', `Every line of purchase order ${po.purchaseOrderNumber} is billed; there is nothing to reopen it for.`);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'issued', autoClosed: false, closedAt: null }), true, 'Purchase order');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_order.reopened', entityType: 'purchase_order', entityId: id });
      await this.emit(txc, PurchaseEvents.purchaseOrderReopened.eventType, after, { automatic: false });
      return after;
    });
  }

  /** Voids an issued order that no bill (other than void ones) refers to (drafts are deleted instead). */
  async void(ctx: ServiceContext, id: string, input: { version: number; reason: string }): Promise<PurchaseOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const po = await this.locked(txc, id);
      if (po.status !== 'issued') throw invalidTransition('Purchase order', po.status, po.status === 'draft' ? 'void (delete the draft instead)' : 'void');
      if ((await tx.bill.count({ where: { organisationId: ctx.organisationId, purchaseOrderId: id, status: { not: 'void' } } })) > 0) {
        throw businessRule('order_billed', `Purchase order ${po.purchaseOrderNumber} has bills; void or delete them first.`);
      }
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { status: 'void', voidedAt: new Date(), voidReason: input.reason }), true, 'Purchase order');
      const after = await this.get(txc, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'purchase_order.voided', entityType: 'purchase_order', entityId: id, metadata: { reason: input.reason } });
      await this.emit(txc, PurchaseEvents.purchaseOrderVoided.eventType, after);
      return after;
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<PurchaseOrderFull> {
    const po = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!po) throw notFound('Purchase order');
    return po;
  }

  async view(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<PurchaseOrderView> {
    const order = await this.get(ctx, id);
    return { order, quantities: await purchaseOrderQuantities(ctx.db, ctx.organisationId, id) };
  }

  list(ctx: ServiceContext, f: PurchaseOrderFilter, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<PurchaseOrderFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Purchase order');
    return this.get(ctx, id);
  }

  private async prepare(ctx: TxContext, input: PurchaseOrderCreateInput) {
    const vendor = await vendorService.requireActive(ctx, input.vendorId);
    const orderDate = input.orderDate ?? todayIst();
    if (input.expectedDeliveryDate && input.expectedDeliveryDate < orderDate) throw businessRule('invalid_date', 'The expected delivery date cannot be before the order date.');
    const doc = await computePurchaseDocument(ctx, vendor, input);
    return {
      header: {
        ...doc.header,
        vendorId: vendor.id,
        orderDate: toDbDate(orderDate),
        expectedDeliveryDate: input.expectedDeliveryDate ? toDbDate(input.expectedDeliveryDate) : null,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
      },
      lineRows: doc.lineRows,
    };
  }

  private async emit(ctx: TxContext, eventType: string, po: PurchaseOrderFull, extra: Record<string, boolean> = {}): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'purchase_order',
      aggregateId: po.id,
      idempotencyKey: `purchase_order:${po.id}:${po.status}:v${String(po.version)}`,
      correlationId: ctx.actor.requestId,
      payload: { purchaseOrderId: po.id, purchaseOrderNumber: po.purchaseOrderNumber, vendorId: po.vendorId, total: money(po.total), status: po.status, ...extra },
    });
  }
}

export const purchaseOrderService = new PurchaseOrderService();
