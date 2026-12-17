import express from 'express';
import type { ApiRouter } from '../../../common/http/endpoint.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { AttachmentController } from '../controllers/attachment.controller.js';
import { AttachmentDto } from '../dto/attachment.dto.js';
import { AttachmentListQuery, AttachmentUploadQuery } from '../validators/attachment.schema.js';

const tags = ['Documents'];

/** Module 16 routes for attachments (mounted under /api/v1). */
export function registerAttachmentRoutes(api: ApiRouter, c: AttachmentController, events: SecurityEventService, maxBytes: number): void {
  const can = (action: Action) => [requirePermission(events, 'documents', action)];
  const rawFile = express.raw({ type: 'application/octet-stream', limit: maxBytes });

  api.endpoint({
    method: 'get', path: '/attachments', summary: "Files attached to one record", tags, auth: 'session',
    description: "Needs documents:view and view permission on the record's own module (e.g. purchases for a bill).",
    query: AttachmentListQuery, middleware: can('view'),
    success: { status: 200, description: 'Attachments, oldest first', schema: z.array(AttachmentDto) },
    errors: [400, 401, 403, 404], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'post', path: '/attachments', summary: 'Attach a file to a record', tags, auth: 'session',
    description:
      'Send the file itself as the body with Content-Type: application/octet-stream (no multipart, no base64). ' +
      'The type is detected from the bytes: PDF, PNG, JPEG, WebP, .xlsx, .docx, CSV or plain text; anything else is refused. ' +
      `At most ${String(Math.floor(maxBytes / (1024 * 1024)))} MB per file and 10 files per record; the same file twice on one record is refused. ` +
      "Needs documents:edit and edit permission on the record's own module.",
    binaryBody: 'application/octet-stream',
    query: AttachmentUploadQuery, middleware: [...can('edit'), rawFile],
    success: { status: 201, description: 'Attachment', schema: AttachmentDto },
    errors: [400, 401, 403, 404, 413, 422], handler: (req, { query }) => c.upload(req, query),
  });
  api.endpoint({
    method: 'get', path: '/attachments/:id', summary: "An attachment's details", tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Attachment', schema: AttachmentDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/attachments/:id/download', summary: 'Download the file', tags, auth: 'session',
    description: 'Always served as a download (Content-Disposition: attachment) with the detected type, nosniff and a sandboxing CSP.',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'The file', contentType: 'application/octet-stream' },
    errors: [401, 403, 404], handler: (req, { params }, res) => c.download(req, res, params.id),
  });
  api.endpoint({
    method: 'delete', path: '/attachments/:id', summary: 'Remove an attachment (needs delete permission; the file is deleted)', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Removed' },
    errors: [401, 403, 404], handler: (req, { params }) => c.remove(req, params.id),
  });
}
