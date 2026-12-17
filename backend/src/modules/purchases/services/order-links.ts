import { businessRule } from '../../../common/errors/app-error.js';
import type { TxContext } from '../../../common/http/context.js';
import { money } from '../../../common/utils/db-values.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import { fullyBilled, orderLineQuantities, quantityPerOrderLine, type OrderLineQuantities } from '../../shared/order-quantities.js';
import { PurchaseEvents } from '../events/purchases.events.js';

/**
 * Links between bills and the purchase orders they bill. Same rules as the
 * sales side (shared/order-quantities): no purchase order line is billed
 * beyond its ordered quantity, counting every bill that is not void.
 */

/** Per-line ordered / committed (non-void bills) / billed (approved bills) quantities of a purchase order. */
export function purchaseOrderQuantities(db: TenantDb, organisationId: number, purchaseOrderId: string, excludeBillId?: string): Promise<OrderLineQuantities[]> {
  return orderLineQuantities(db, 'purchase', organisationId, purchaseOrderId, excludeBillId);
}

/**
 * Checks the purchase order links of a bill's lines: one purchase order, of
 * the bill's vendor, issued, quantities within what is left. Locks the order.
 * Returns the purchase order id (null when no line is linked).
 */
export async function checkPurchaseOrderLinks(
  ctx: Pick<TxContext, 'db' | 'organisationId'>,
  input: { vendorId: string; billId?: string | undefined; lines: readonly { purchaseOrderLineId?: string | null | undefined; quantity: string }[] },
): Promise<string | null> {
  const thisBill = quantityPerOrderLine(input.lines, 'purchaseOrderLineId');
  if (thisBill.size === 0) return null;
  const orderLines = await ctx.db.purchaseOrderLine.findMany({
    where: { organisationId: ctx.organisationId, id: { in: [...thisBill.keys()] } },
    select: { id: true, purchaseOrderId: true, description: true },
  });
  if (orderLines.length !== thisBill.size) throw businessRule('purchase_order_line_unknown', 'A line refers to a purchase order line that does not exist.');
  if (new Set(orderLines.map((l) => l.purchaseOrderId)).size !== 1) throw businessRule('purchase_order_mixed', 'A bill can bill lines of one purchase order only.');
  const purchaseOrderId = orderLines[0]?.purchaseOrderId as string;
  await ctx.db.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${purchaseOrderId}::uuid AND organisation_id = ${ctx.organisationId} FOR UPDATE`;
  const order = await ctx.db.purchaseOrder.findFirstOrThrow({ where: { id: purchaseOrderId, organisationId: ctx.organisationId }, select: { vendorId: true, status: true, purchaseOrderNumber: true } });
  if (order.vendorId !== input.vendorId) throw businessRule('purchase_order_other_vendor', `Purchase order ${order.purchaseOrderNumber} belongs to another vendor.`);
  if (order.status !== 'issued') throw businessRule('purchase_order_not_open', `Purchase order ${order.purchaseOrderNumber} is ${order.status}; only issued orders are billed.`);
  const quantities = new Map((await purchaseOrderQuantities(ctx.db, ctx.organisationId, purchaseOrderId, input.billId)).map((q) => [q.lineId, q]));
  for (const [lineId, qty] of thisBill) {
    const q = quantities.get(lineId);
    if (q && q.committed.plus(qty).gt(q.ordered)) {
      const description = orderLines.find((l) => l.id === lineId)?.description ?? '';
      throw businessRule(
        'order_quantity_exceeded',
        `"${description}": ${q.ordered.toString()} ordered, ${q.committed.toString()} already on other bills; ${qty.toString()} more would exceed the order.`,
        { purchaseOrderLineId: lineId, ordered: q.ordered.toString(), alreadyBilled: q.committed.toString(), requested: qty.toString() },
      );
    }
  }
  return purchaseOrderId;
}

/** Closes an issued order once fully billed (approved bills); reopens one that closed that way when a bill is voided. */
export async function refreshPurchaseOrderStatus(ctx: Pick<TxContext, 'db' | 'organisationId' | 'actor'>, purchaseOrderId: string): Promise<void> {
  const { db, organisationId } = ctx;
  // Lock the order first: two documents of one order approved or voided at the same
  // time must not both read "not fully billed" and leave the order open (or both close it).
  // Locks are always taken document first, order second, so this cannot deadlock.
  await db.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${purchaseOrderId}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
  const order = await db.purchaseOrder.findFirst({ where: { id: purchaseOrderId, organisationId }, select: { status: true, autoClosed: true } });
  if (!order) return;
  const full = fullyBilled(await purchaseOrderQuantities(db, organisationId, purchaseOrderId));
  let event: typeof PurchaseEvents.purchaseOrderClosed | typeof PurchaseEvents.purchaseOrderReopened;
  if (order.status === 'issued' && full) {
    await db.purchaseOrder.update({ where: { id: purchaseOrderId }, data: { status: 'closed', autoClosed: true, closedAt: new Date(), version: { increment: 1 } } });
    event = PurchaseEvents.purchaseOrderClosed;
  } else if (order.status === 'closed' && order.autoClosed && !full) {
    await db.purchaseOrder.update({ where: { id: purchaseOrderId }, data: { status: 'issued', autoClosed: false, closedAt: null, version: { increment: 1 } } });
    event = PurchaseEvents.purchaseOrderReopened;
  } else {
    return;
  }
  const after = await db.purchaseOrder.findFirstOrThrow({ where: { id: purchaseOrderId, organisationId } });
  await emitEvent(db, organisationId, {
    eventType: event.eventType,
    aggregateType: 'purchase_order',
    aggregateId: purchaseOrderId,
    idempotencyKey: `purchase_order:${purchaseOrderId}:${after.status}:v${String(after.version)}`,
    correlationId: ctx.actor.requestId,
    payload: { purchaseOrderId, purchaseOrderNumber: after.purchaseOrderNumber, vendorId: after.vendorId, total: money(after.total), status: after.status, automatic: true },
  });
}
