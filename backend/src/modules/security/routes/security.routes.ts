import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { SecurityController } from '../controllers/security.controller.js';
import { AuditEntryDto, MeDto, SessionDto } from '../dto/security.dto.js';
import { AuditListQuery, UuidParam } from '../validators/security.schema.js';

/** Module 14 routes (mounted under /api/v1). */
export function registerSecurityRoutes(api: ApiRouter, controller: SecurityController, events: SecurityEventService): void {
  api.endpoint({
    method: 'get',
    path: '/me',
    summary: 'Current user, organisation, role and permissions',
    description: 'Bootstrap call for the web app. 401 → start SSO; 403 NO_ACCESS → suite No-access page; 410 → organisation deleted.',
    tags: ['Security'],
    auth: 'session',
    success: { status: 200, description: 'Current context', schema: MeDto },
    errors: [401, 403, 410, 503],
    handler: (req) => controller.me(req),
  });

  api.endpoint({
    method: 'get',
    path: '/audit-logs',
    summary: 'Audit history of this organisation',
    tags: ['Security'],
    auth: 'session',
    query: AuditListQuery,
    middleware: [requirePermission(events, 'audit', 'view')],
    success: { status: 200, description: 'Page of audit entries, newest first', schema: z.array(AuditEntryDto), meta: PageMetaSchema },
    errors: [400, 401, 403, 410],
    handler: (req, { query }) => controller.listAudit(req, query),
  });

  api.endpoint({
    method: 'get',
    path: '/audit-logs/:id',
    summary: 'One audit entry',
    tags: ['Security'],
    auth: 'session',
    params: UuidParam,
    middleware: [requirePermission(events, 'audit', 'view')],
    success: { status: 200, description: 'Audit entry', schema: AuditEntryDto },
    errors: [400, 401, 403, 404, 410],
    handler: (req, { params }) => controller.getAudit(req, params.id),
  });

  api.endpoint({
    method: 'get',
    path: '/sessions',
    summary: 'My active sessions in this organisation',
    tags: ['Security'],
    auth: 'session',
    success: { status: 200, description: 'Active sessions, most recent first', schema: z.array(SessionDto) },
    errors: [401, 403, 410],
    handler: (req) => controller.listSessions(req),
  });

  api.endpoint({
    method: 'delete',
    path: '/sessions/:id',
    summary: 'Sign out one of my sessions (remote sign-out)',
    tags: ['Security'],
    auth: 'session',
    params: UuidParam,
    success: { status: 204, description: 'Session ended' },
    errors: [400, 401, 403, 404, 410],
    handler: (req, { params }, res) => controller.endSession(req, res, params.id),
  });
}
