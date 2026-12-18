import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const warehouse = z.object({ warehouseId: z.uuid(), name: z.string(), isPrimary: z.boolean(), status: z.string(), version: z.number().int() });
const adjustment = z.object({ adjustmentId: z.uuid(), adjustmentNumber: z.string(), mode: z.string(), adjustmentDate: z.string(), warehouseId: z.uuid(), status: z.string() });
const transfer = z.object({
  transferOrderId: z.uuid(),
  transferNumber: z.string(),
  fromWarehouseId: z.uuid(),
  toWarehouseId: z.uuid(),
  transferDate: z.string(),
  receivedDate: z.string().nullable(),
  status: z.string(),
});

export const StockEvents = {
  warehouseCreated: defineEvent({ eventType: 'inventory.warehouse.created', eventVersion: 1, aggregateType: 'warehouse', description: 'A warehouse (stock location) was created.', payload: warehouse }),
  warehouseUpdated: defineEvent({ eventType: 'inventory.warehouse.updated', eventVersion: 1, aggregateType: 'warehouse', description: 'A warehouse was changed, made primary, activated or deactivated.', payload: warehouse }),
  warehouseDeleted: defineEvent({ eventType: 'inventory.warehouse.deleted', eventVersion: 1, aggregateType: 'warehouse', description: 'An unused warehouse was deleted.', payload: warehouse }),
  openingStockSet: defineEvent({
    eventType: 'inventory.opening_stock.set',
    eventVersion: 1,
    aggregateType: 'item',
    description: "An item's opening stock was set or replaced (and posted to the Inventory Asset account).",
    payload: z.object({ itemId: z.uuid(), asOfDate: z.string().nullable(), quantity: z.string(), value: z.string() }),
  }),
  stockRevalued: defineEvent({
    eventType: 'inventory.stock.revalued',
    eventVersion: 1,
    aggregateType: 'stock_document',
    description: "A document's stock value changed (FIFO replay after an earlier movement changed) and its stock journal was re-posted.",
    payload: z.object({ sourceType: z.string(), sourceId: z.uuid(), sourceNumber: z.string().nullable(), journalEntryId: z.string().nullable() }),
  }),
  adjustmentAdjusted: defineEvent({ eventType: 'inventory.adjustment.adjusted', eventVersion: 1, aggregateType: 'inventory_adjustment', description: 'An inventory adjustment changed stock and was posted.', payload: adjustment }),
  adjustmentVoided: defineEvent({ eventType: 'inventory.adjustment.voided', eventVersion: 1, aggregateType: 'inventory_adjustment', description: 'An inventory adjustment was voided (stock change and posting undone).', payload: adjustment }),
  transferInitiated: defineEvent({ eventType: 'inventory.transfer_order.initiated', eventVersion: 1, aggregateType: 'transfer_order', description: 'Stock left the source warehouse (in transit).', payload: transfer }),
  transferReceived: defineEvent({ eventType: 'inventory.transfer_order.received', eventVersion: 1, aggregateType: 'transfer_order', description: 'Stock of a transfer order arrived in the destination warehouse.', payload: transfer }),
  transferVoided: defineEvent({ eventType: 'inventory.transfer_order.voided', eventVersion: 1, aggregateType: 'transfer_order', description: 'A transfer order was voided and its stock movements removed.', payload: transfer }),
};
