/**
 * Module 16 — Documents (public interface): files attached to records.
 * Depends on Security (audit) only; it reads other modules' records solely to
 * check that an attachment's record exists in the organisation, and removes a
 * record's attachments when the record is deleted (recordLifecycle hook).
 */
import type { Logger } from '../../common/logging/logger.js';
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { recordLifecycle } from '../shared/record-lifecycle.js';
import { AttachmentController } from './controllers/attachment.controller.js';
import { registerAttachmentRoutes } from './routes/attachment.routes.js';
import { attachmentService } from './services/attachment.service.js';

export { attachmentService, AttachmentService } from './services/attachment.service.js';

export function registerDocumentsModule(api: ApiRouter, deps: { events: SecurityEventService; dataDir: string; maxBytes: number; logger?: Pick<Logger, 'warn'> }): void {
  attachmentService.configure({ dataDir: deps.dataDir, maxBytes: deps.maxBytes, ...(deps.logger ? { logger: deps.logger } : {}) });
  recordLifecycle.onDeleted('documents.attachments', (ctx, kind, id) => attachmentService.removeAllFor(ctx, kind, id));
  registerAttachmentRoutes(api, new AttachmentController(attachmentService, deps.events), deps.events, deps.maxBytes);
}
