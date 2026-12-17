import type { ApiRouter } from '../../common/http/endpoint.js';
import type { AppConfig } from '../../config/env.js';
import { z } from '../../openapi/zod.js';
import type { SecurityEventService } from '../security-events/security-events.service.js';
import { SESSION_COOKIE, clearHostCookie, readCookie } from '../session/cookies.js';
import type { SessionService } from '../session/session.service.js';

/** POST /api/auth/logout — ends the CORREM BOOKS session and hands over to the suite's sign-out. */
export function registerLogoutRoute(
  api: ApiRouter,
  deps: { config: AppConfig; sessions: SessionService; events: SecurityEventService },
): void {
  api.endpoint({
    method: 'post',
    path: '/logout',
    summary: 'Sign out',
    description:
      'Revokes the current session and clears the cookie. Returns the suite sign-out URL the browser should go to next (account flow is owned by Correm Suite). Safe to call without a session.',
    tags: ['Authentication'],
    auth: 'session',
    success: { status: 200, description: 'Signed out', schema: z.object({ redirectTo: z.string() }) },
    errors: [403, 429],
    handler: async (req, _input, res) => {
      const auth = await deps.sessions.resolve(readCookie(req, SESSION_COOKIE));
      if (auth) {
        await deps.sessions.revoke(auth.session.id, 'logout');
        await deps.events.record({ type: 'logout', organisationId: auth.organisation.id, userId: auth.user.id, req });
      }
      clearHostCookie(res, SESSION_COOKIE);
      return { data: { redirectTo: deps.config.suite.logoutUrl ?? '/' } };
    },
  });
}
