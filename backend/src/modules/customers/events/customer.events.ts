import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const payload = z.object({ customerId: z.uuid(), displayName: z.string(), version: z.number().int() });

export const CustomerEvents = {
  created: defineEvent({ eventType: 'customers.customer.created', eventVersion: 1, aggregateType: 'customer', description: 'A customer was created.', payload }),
  updated: defineEvent({ eventType: 'customers.customer.updated', eventVersion: 1, aggregateType: 'customer', description: 'A customer was changed (including status).', payload }),
  deleted: defineEvent({ eventType: 'customers.customer.deleted', eventVersion: 1, aggregateType: 'customer', description: 'An unused customer was deleted.', payload }),
};
