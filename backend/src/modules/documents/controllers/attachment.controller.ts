import { pipeline } from 'node:stream/promises';
import type { Request, Response } from 'express';
import { badRequest, forbidden } from '../../../common/errors/app-error.js';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import type { AttachmentEntity } from '../../../generated/tenant/client.js';
import type { z } from '../../../openapi/zod.js';
import { tenantOf } from '../../../platform/permissions/access.middleware.js';
import { can, type Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import { toAttachmentDto } from '../dto/attachment.dto.js';
import { ATTACHMENT_TARGETS } from '../services/attachment-targets.js';
import type { AttachmentService } from '../services/attachment.service.js';
import type { AttachmentListQuery, AttachmentUploadQuery } from '../validators/attachment.schema.js';

/** RFC 6266 / 5987 Content-Disposition that is safe for any file name. */
function contentDisposition(fileName: string): string {
  const fallback = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

/** HTTP layer of attachments (Module 16). */
export class AttachmentController {
  constructor(
    private readonly attachments: AttachmentService,
    private readonly events: SecurityEventService,
  ) {}

  /**
   * Record-level permission: the route checks `documents:<action>`; the
   * record's own resource must allow it too (a bill's files need purchases).
   */
  private assertRecordPermission(req: Request, entityType: AttachmentEntity, action: Action): void {
    const tenant = tenantOf(req);
    const resource = ATTACHMENT_TARGETS[entityType].resource;
    if (can(tenant.role, resource, action)) return;
    this.events.recordAsync({
      type: 'access.denied',
      severity: 'warning',
      organisationId: tenant.organisation.id,
      userId: tenant.user.id,
      req,
      details: { resource, action, role: tenant.role, path: req.path },
    });
    throw forbidden();
  }

  async list(req: Request, q: z.output<typeof AttachmentListQuery>): Promise<EndpointResult> {
    const entityType = q.entityType as AttachmentEntity;
    this.assertRecordPermission(req, entityType, 'view');
    const ctx = contextOf(req);
    await this.attachments.requireTarget(ctx, entityType, q.entityId);
    return { data: (await this.attachments.list(ctx, entityType, q.entityId)).map(toAttachmentDto) };
  }

  async upload(req: Request, q: z.output<typeof AttachmentUploadQuery>): Promise<EndpointResult> {
    const entityType = q.entityType as AttachmentEntity;
    this.assertRecordPermission(req, entityType, 'edit');
    const body: unknown = req.body;
    if (!Buffer.isBuffer(body)) throw badRequest('Send the file itself as the request body with Content-Type: application/octet-stream.');
    const a = await this.attachments.add(contextOf(req), { entityType, entityId: q.entityId, fileName: q.fileName, content: body });
    return { data: toAttachmentDto(a) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const a = await this.attachments.get(ctx, id);
    this.assertRecordPermission(req, a.entityType, 'view');
    return { data: toAttachmentDto(a) };
  }

  async download(req: Request, res: Response, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const a = await this.attachments.get(ctx, id);
    this.assertRecordPermission(req, a.entityType, 'view');
    const { stream, size } = await this.attachments.open(ctx, a);
    res.status(200);
    res.setHeader('Content-Type', a.contentType);
    res.setHeader('Content-Length', String(size));
    res.setHeader('Content-Disposition', contentDisposition(a.fileName));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    try {
      // pipeline closes the file when the client goes away mid-download.
      await pipeline(stream, res);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ERR_STREAM_PREMATURE_CLOSE') return undefined; // client disconnected
      if (!res.headersSent) throw err;
      res.destroy(); // headers already sent: cut the connection rather than send a JSON error into a file body
    }
    return undefined;
  }

  async remove(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const a = await this.attachments.get(ctx, id);
    this.assertRecordPermission(req, a.entityType, 'delete');
    await this.attachments.remove(ctx, id);
    return undefined;
  }
}
