import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { z } from '../../../openapi/zod.js';

export const AuditListQuery = PageQuerySchema.extend({
  entityType: z.string().max(100).optional(),
  entityId: z.string().max(100).optional(),
  action: z.string().max(100).optional(),
  from: z.coerce.date().optional().openapi({ description: 'Inclusive lower bound (ISO date-time)' }),
  to: z.coerce.date().optional().openapi({ description: 'Exclusive upper bound (ISO date-time)' }),
});

export const UuidParam = z.object({ id: z.uuid() });
