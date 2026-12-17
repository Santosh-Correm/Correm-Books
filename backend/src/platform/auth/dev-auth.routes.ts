import { noAccess, notFound } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { AppConfig } from '../../config/env.js';
import { z } from '../../openapi/zod.js';
import type { LoginService } from './login.service.js';
import { SESSION_COOKIE, setHostCookie } from '../session/cookies.js';
import type { SessionService } from '../session/session.service.js';
import { DEV_ORGANISATIONS, DEV_USERS } from './dev-fixtures.js';

/**
 * DEVELOPMENT ONLY sign-in, replacing the suite SSO on a developer machine.
 * Mounted only when AUTH_MODE=dev. Configuration validation already refuses
 * that mode in production and on non-loopback hosts; this is a second check.
 */
export function registerDevAuthRoutes(
  api: ApiRouter,
  deps: { config: AppConfig; login: LoginService; sessions: SessionService },
): void {
  if (deps.config.isProduction || deps.config.auth.mode !== 'dev') {
    throw new Error('Development sign-in must never be mounted outside AUTH_MODE=dev in a non-production environment');
  }

  api.endpoint({
    method: 'get',
    path: '/dev/fixtures',
    summary: '[Development only] List test users and organisations',
    tags: ['Development'],
    auth: 'none',
    success: {
      status: 200,
      description: 'Fixtures',
      schema: z.object({
        organisations: z.array(z.object({ platformOrgId: z.string(), name: z.string() })),
        users: z.array(z.object({ key: z.string(), name: z.string(), email: z.string(), memberships: z.array(z.unknown()) })),
      }),
    },
    handler: () => ({
      data: {
        organisations: DEV_ORGANISATIONS,
        users: DEV_USERS.map((u) => ({ key: u.key, name: u.name, email: u.email, memberships: u.memberships })),
      },
    }),
  });

  api.endpoint({
    method: 'post',
    path: '/dev/login',
    summary: '[Development only] Sign in as a test user',
    tags: ['Development'],
    auth: 'none',
    body: z.object({ user: z.string().min(1).max(64), organisation: z.string().min(1).max(64) }),
    success: { status: 200, description: 'Signed in', schema: z.object({ redirectTo: z.string() }) },
    errors: [400, 403, 404, 410],
    handler: async (req, { body }, res) => {
      const user = DEV_USERS.find((u) => u.key === body.user);
      const membership = user?.memberships.find((m) => m.platformOrgId === body.organisation);
      const org = DEV_ORGANISATIONS.find((o) => o.platformOrgId === body.organisation);
      if (!user || !membership || !org) throw notFound('Test user or organisation');
      const outcome = await deps.login.complete(
        {
          platformUserId: user.platformUserId,
          email: user.email,
          name: user.name,
          platformOrgId: org.platformOrgId,
          orgName: org.name,
          role: membership.role,
          seat: membership.seat,
        },
        { authMethod: 'dev', ip: req.ip, userAgent: req.get('user-agent'), requestId: req.requestId },
      );
      if (outcome.kind === 'no_access') throw noAccess(deps.config.suite.noAccessUrl, outcome.reason);
      setHostCookie(res, SESSION_COOKIE, outcome.token, { maxAgeSeconds: deps.sessions.absoluteMaxAgeSeconds, sameSite: 'Lax' });
      return { data: { redirectTo: '/' } };
    },
  });
}
