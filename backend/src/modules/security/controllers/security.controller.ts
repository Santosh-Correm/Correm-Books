import type { Request, Response } from 'express';
import { notFound } from '../../../common/errors/app-error.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import type { AppConfig } from '../../../config/env.js';
import { actorOf, tenantOf } from '../../../platform/permissions/access.middleware.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import { SESSION_COOKIE, clearHostCookie } from '../../../platform/session/cookies.js';
import type { SessionService } from '../../../platform/session/session.service.js';
import { toAuditEntryDto, toMeDto, toSessionDto } from '../dto/security.dto.js';
import type { AuditService } from '../services/audit.service.js';
import type { AuditListQuery } from '../validators/security.schema.js';
import type { z } from '../../../openapi/zod.js';

export interface SecurityControllerDeps {
  config: AppConfig;
  sessions: SessionService;
  events: SecurityEventService;
  audit: AuditService;
}

/** HTTP layer of the Security module: reads the request, calls services, maps DTOs. */
export class SecurityController {
  constructor(private readonly deps: SecurityControllerDeps) {}

  me(req: Request): EndpointResult {
    return { data: toMeDto(tenantOf(req), req.auth?.session, this.deps.config) };
  }

  async listAudit(req: Request, query: z.output<typeof AuditListQuery>): Promise<EndpointResult> {
    const t = tenantOf(req);
    const { rows, total } = await this.deps.audit.list(t.db, { organisationId: t.organisation.id, ...query }, query);
    return { data: rows.map(toAuditEntryDto), meta: pageMeta(query, total) };
  }

  async getAudit(req: Request, id: string): Promise<EndpointResult> {
    const t = tenantOf(req);
    return { data: toAuditEntryDto(await this.deps.audit.get(t.db, t.organisation.id, id)) };
  }

  async listSessions(req: Request): Promise<EndpointResult> {
    const t = tenantOf(req);
    const rows = await this.deps.sessions.listActive(t.user.id, t.organisation.id);
    return { data: rows.map((s) => toSessionDto(s, req.auth?.session.id)) };
  }

  /** Remote sign-out of one of the caller's own sessions (404 for anyone else's). */
  async endSession(req: Request, res: Response, id: string): Promise<EndpointResult> {
    const t = tenantOf(req);
    const owned = await this.deps.sessions.findOwned(id, t.user.id, t.organisation.id);
    if (!owned || owned.revokedAt) throw notFound('Session');
    await this.deps.sessions.revoke(owned.id, 'user_signed_out_session');
    await this.deps.audit.record(t.db, t.organisation.id, actorOf(req), { action: 'session.revoked', entityType: 'session', entityId: owned.id });
    await this.deps.events.record({ type: 'session.revoked', organisationId: t.organisation.id, userId: t.user.id, req });
    if (owned.id === req.auth?.session.id) clearHostCookie(res, SESSION_COOKIE);
    return undefined;
  }
}
