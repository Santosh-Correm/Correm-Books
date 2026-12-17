import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const attachment = z.object({ attachmentId: z.uuid(), entityType: z.string(), entityId: z.uuid(), fileName: z.string(), contentType: z.string(), sizeBytes: z.number() });

export const DocumentEvents = {
  attachmentAdded: defineEvent({ eventType: 'documents.attachment.added', eventVersion: 1, aggregateType: 'attachment', description: 'A file was attached to a record.', payload: attachment }),
  attachmentRemoved: defineEvent({ eventType: 'documents.attachment.removed', eventVersion: 1, aggregateType: 'attachment', description: 'An attached file was removed (the file is deleted from disk).', payload: attachment }),
};
