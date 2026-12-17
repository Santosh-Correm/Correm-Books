import type { Request, RequestHandler } from 'express';
import { forbidden, noAccess, organisationDeleted, unauthenticated } from '../../common/errors/app-error.js';
import type { Actor, TenantContext } from '../../database/tenant-context.js';
import type { TenantDatabaseManager } from '../../database/tenant-databases.js';
import type { SecurityEventService } from '../security-events/security-events.service.js';
import { SESSION_COOKIE, readCookie } from '../session/cookies.js';
import type { SessionService } from '../session/session.service.js';
import { can, mapSuiteRole, type Action, type Resource } from './permissions.js';
import type { SeatAccessService } from '../seat-access/seat-access.service.js';

/** Step 1–2: a valid server-side session, else 401 (never data). */
export function requireSession(sessions: SessionService): RequestHandler {
  return async (req, _res, next) => {
    const auth = await sessions.resolve(readCookie(req, SESSION_COOKIE));
    if (!auth) {
      next(unauthenticated());
      return;
    }
    req.auth = auth;
    next();
  };
}

/**
 * Steps 3–5 and 8: organisation still exists (else 410), user is a member with a
 * seat (else 403 NO_ACCESS → suite "No access" page), role resolved, and the
 * organisation's own database attached to the request.
 */
export function requireOrganisationAccess(deps: {
  seats: SeatAccessService;
  tenants: TenantDatabaseManager;
  noAccessUrl: string | undefined;
}): RequestHandler {
  return async (req, _res, next) => {
    const auth = req.auth;
    if (!auth) {
      next(unauthenticated());
      return;
    }
    const { organisation, user } = auth;
    if (organisation.status === 'deleted' || organisation.status === 'deleting') {
      next(organisationDeleted());
      return;
    }
    if (!auth.membership) {
      next(noAccess(deps.noAccessUrl, 'not_a_member'));
      return;
    }
    const membership = await deps.seats.ensureSeat(user, organisation, auth.membership);
    const tenant: TenantContext = {
      organisation,
      user,
      membership,
      role: mapSuiteRole(membership.suiteRole),
      db: await deps.tenants.get(organisation.id),
    };
    req.tenant = tenant;
    next();
  };
}

/** Step 7: module/action permission, enforced on the server for every protected endpoint. */
/** Permission a middleware enforces, published in the OpenAPI document as x-permission. */
export const PERMISSION = Symbol('permission');
export type PermissionTagged = RequestHandler & { [PERMISSION]?: string };

export function requirePermission(events: SecurityEventService, resource: Resource, action: Action): RequestHandler {
  const handler: PermissionTagged = (req, _res, next) => {
    const tenant = req.tenant;
    if (!tenant) {
      next(unauthenticated());
      return;
    }
    if (!can(tenant.role, resource, action)) {
      events.recordAsync({
        type: 'access.denied',
        severity: 'warning',
        organisationId: tenant.organisation.id,
        userId: tenant.user.id,
        req,
        details: { resource, action, role: tenant.role, path: req.path },
      });
      next(forbidden());
      return;
    }
    next();
  };
  handler[PERMISSION] = `${resource}:${action}`;
  return handler;
}

/** The tenant context of a request that passed requireOrganisationAccess. */
export function tenantOf(req: Request): TenantContext {
  if (!req.tenant) throw unauthenticated();
  return req.tenant;
}

export function actorOf(req: Request): Actor {
  const tenant = req.tenant;
  return {
    type: 'user',
    userId: tenant?.user.platformUserId ?? null,
    name: tenant?.user.displayName ?? null,
    requestId: req.requestId,
    ip: req.ip ?? null,
  };
}
