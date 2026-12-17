import { z } from '../../../openapi/zod.js';
import { ATTACHMENT_ENTITIES } from '../services/attachment-targets.js';

const EntityType = z.enum(ATTACHMENT_ENTITIES as [string, ...string[]]).openapi({ description: 'Kind of record the file belongs to' });

export const AttachmentListQuery = z.object({ entityType: EntityType, entityId: z.uuid() }).strict();

export const AttachmentUploadQuery = z
  .object({
    entityType: EntityType,
    entityId: z.uuid(),
    fileName: z.string().trim().min(1).max(255).openapi({ description: "The file's name as the user chose it (shown and used for downloads; the type is taken from the bytes)" }),
  })
  .strict();
