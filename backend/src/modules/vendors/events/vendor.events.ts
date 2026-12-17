import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const payload = z.object({ vendorId: z.uuid(), displayName: z.string(), version: z.number().int() });

export const VendorEvents = {
  created: defineEvent({ eventType: 'vendors.vendor.created', eventVersion: 1, aggregateType: 'vendor', description: 'A vendor was created.', payload }),
  updated: defineEvent({ eventType: 'vendors.vendor.updated', eventVersion: 1, aggregateType: 'vendor', description: 'A vendor was changed (including status).', payload }),
  deleted: defineEvent({ eventType: 'vendors.vendor.deleted', eventVersion: 1, aggregateType: 'vendor', description: 'An unused vendor was deleted.', payload }),
};
