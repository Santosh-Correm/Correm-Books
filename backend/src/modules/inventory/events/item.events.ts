import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const payload = z.object({ itemId: z.uuid(), name: z.string(), version: z.number().int() });

export const ItemEvents = {
  created: defineEvent({ eventType: 'inventory.item.created', eventVersion: 1, aggregateType: 'item', description: 'An item was created.', payload }),
  updated: defineEvent({ eventType: 'inventory.item.updated', eventVersion: 1, aggregateType: 'item', description: 'An item was changed (including status).', payload }),
};
