import { businessRule } from '../../../common/errors/app-error.js';
import type { TxContext } from '../../../common/http/context.js';
import { money } from '../../../common/utils/db-values.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import { fullyBilled, orderLineQuantities, quantityPerOrderLine, type OrderLineQuantities } from '../../shared/order-quantities.js';
import { SalesEvents } from '../events/sales.events.js';

/**
 * Links between invoices and the estimates / sales orders they come from.
 * Shared by the invoice, estimate and sales order services (one place, no
 * import cycle between them). Quantities: see shared/order-quantities.
 */

export type { OrderLineQuantities };

/** Per-line ordered / committed (non-void invoices) / billed (approved invoices) quantities of a sales order. */
export function salesOrderQuantities(db: TenantDb, organisationId: number, salesOrderId: string, excludeInvoiceId?: string): Promise<OrderLineQuantities[]> {
  return orderLineQuantities(db, 'sales', organisationId, salesOrderId, excludeInvoiceId);
}

/**
 * Checks the sales order links of an invoice's lines: one sales order, of the
 * invoice's customer, confirmed, and no line invoiced beyond its ordered
 * quantity (counting every other invoice that is not void). Locks the order,
 * so two invoices cannot both take the last units. Returns the sales order id
 * (null when no line is linked).
 */
export async function checkSalesOrderLinks(
  ctx: Pick<TxContext, 'db' | 'organisationId'>,
  input: { customerId: string; invoiceId?: string | undefined; lines: readonly { salesOrderLineId?: string | null | undefined; quantity: string }[] },
): Promise<string | null> {
  const thisInvoice = quantityPerOrderLine(input.lines, 'salesOrderLineId');
  if (thisInvoice.size === 0) return null;
  const orderLines = await ctx.db.salesOrderLine.findMany({
    where: { organisationId: ctx.organisationId, id: { in: [...thisInvoice.keys()] } },
    select: { id: true, salesOrderId: true, description: true },
  });
  if (orderLines.length !== thisInvoice.size) throw businessRule('sales_order_line_unknown', 'A line refers to a sales order line that does not exist.');
  const orderIds = new Set(orderLines.map((l) => l.salesOrderId));
  if (orderIds.size !== 1) throw businessRule('sales_order_mixed', 'An invoice can bill lines of one sales order only.');
  const salesOrderId = orderLines[0]?.salesOrderId as string;
  await ctx.db.$queryRaw`SELECT id FROM sales_orders WHERE id = ${salesOrderId}::uuid AND organisation_id = ${ctx.organisationId} FOR UPDATE`;
  const order = await ctx.db.salesOrder.findFirstOrThrow({ where: { id: salesOrderId, organisationId: ctx.organisationId }, select: { customerId: true, status: true, salesOrderNumber: true } });
  if (order.customerId !== input.customerId) throw businessRule('sales_order_other_customer', `Sales order ${order.salesOrderNumber} belongs to another customer.`);
  if (order.status !== 'confirmed') throw businessRule('sales_order_not_open', `Sales order ${order.salesOrderNumber} is ${order.status}; only confirmed orders are invoiced.`);
  const quantities = new Map((await salesOrderQuantities(ctx.db, ctx.organisationId, salesOrderId, input.invoiceId)).map((q) => [q.lineId, q]));
  for (const [lineId, qty] of thisInvoice) {
    const q = quantities.get(lineId);
    if (q && q.committed.plus(qty).gt(q.ordered)) {
      const description = orderLines.find((l) => l.id === lineId)?.description ?? '';
      throw businessRule(
        'order_quantity_exceeded',
        `"${description}": ${q.ordered.toString()} ordered, ${q.committed.toString()} already on other invoices; ${qty.toString()} more would exceed the order.`,
        { salesOrderLineId: lineId, ordered: q.ordered.toString(), alreadyInvoiced: q.committed.toString(), requested: qty.toString() },
      );
    }
  }
  return salesOrderId;
}

/**
 * Closes a confirmed order whose every line is fully invoiced (approved
 * invoices), and reopens one that closed that way when an invoice is voided.
 * Orders closed by hand stay closed. Emits the closed / reopened event.
 */
export async function refreshSalesOrderStatus(ctx: Pick<TxContext, 'db' | 'organisationId' | 'actor'>, salesOrderId: string): Promise<void> {
  const { db, organisationId } = ctx;
  // Lock the order first: two documents of one order approved or voided at the same
  // time must not both read "not fully billed" and leave the order open (or both close it).
  // Locks are always taken document first, order second, so this cannot deadlock.
  await db.$queryRaw`SELECT id FROM sales_orders WHERE id = ${salesOrderId}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
  const order = await db.salesOrder.findFirst({ where: { id: salesOrderId, organisationId }, select: { status: true, autoClosed: true } });
  if (!order) return;
  const full = fullyBilled(await salesOrderQuantities(db, organisationId, salesOrderId));
  let event: typeof SalesEvents.salesOrderClosed | typeof SalesEvents.salesOrderReopened;
  if (order.status === 'confirmed' && full) {
    await db.salesOrder.update({ where: { id: salesOrderId }, data: { status: 'closed', autoClosed: true, closedAt: new Date(), version: { increment: 1 } } });
    event = SalesEvents.salesOrderClosed;
  } else if (order.status === 'closed' && order.autoClosed && !full) {
    await db.salesOrder.update({ where: { id: salesOrderId }, data: { status: 'confirmed', autoClosed: false, closedAt: null, version: { increment: 1 } } });
    event = SalesEvents.salesOrderReopened;
  } else {
    return;
  }
  const after = await db.salesOrder.findFirstOrThrow({ where: { id: salesOrderId, organisationId } });
  await emitEvent(db, organisationId, {
    eventType: event.eventType,
    aggregateType: 'sales_order',
    aggregateId: salesOrderId,
    idempotencyKey: `sales_order:${salesOrderId}:${after.status}:v${String(after.version)}`,
    correlationId: ctx.actor.requestId,
    payload: { salesOrderId, salesOrderNumber: after.salesOrderNumber, customerId: after.customerId, total: money(after.total), status: after.status, automatic: true },
  });
}

/**
 * A converted estimate whose invoice / sales order drafts were all deleted is
 * accepted again (it can be converted anew). Void documents do not count.
 */
export async function releaseEstimate(db: TenantDb, organisationId: number, estimateId: string): Promise<void> {
  const still = (await db.invoice.count({ where: { organisationId, estimateId, status: { not: 'void' } } })) + (await db.salesOrder.count({ where: { organisationId, estimateId, status: { not: 'void' } } }));
  if (still === 0) {
    await db.estimate.updateMany({ where: { id: estimateId, organisationId, status: 'converted' }, data: { status: 'accepted', convertedAt: null, version: { increment: 1 } } });
  }
}
