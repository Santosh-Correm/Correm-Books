import type { Attachment } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';

export const AttachmentDto = z
  .object({
    id: z.string(), entityType: z.string(), entityId: z.string(), fileName: z.string(), contentType: z.string(), sizeBytes: z.number(),
    sha256: z.string(), uploadedBy: z.string(), createdAt: z.string(),
  })
  .openapi('Attachment');

export function toAttachmentDto(a: Attachment): z.output<typeof AttachmentDto> {
  return {
    id: a.id, entityType: a.entityType, entityId: a.entityId, fileName: a.fileName, contentType: a.contentType, sizeBytes: a.sizeBytes,
    sha256: a.sha256, uploadedBy: a.uploadedBy, createdAt: a.createdAt.toISOString(),
  };
}
