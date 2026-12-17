import type { Response } from 'express';
import { AppError } from '../../common/errors/app-error.js';
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { Logger } from '../../common/logging/logger.js';
import { randomToken, safeEqual, sha256Hex } from '../../common/security/crypto.js';
import type { AppConfig } from '../../config/env.js';
import type { ControlClient } from '../../database/prisma-client.js';
import { z } from '../../openapi/zod.js';
import type { LoginService } from '../auth/login.service.js';
import type { SecurityEventService } from '../security-events/security-events.service.js';
import { SESSION_COOKIE, SSO_STATE_COOKIE, clearHostCookie, readCookie, setHostCookie } from '../session/cookies.js';
import type { SessionService } from '../session/session.service.js';
import { SsoAssertionError, type SuiteAssertionVerifier } from './assertion.js';
import { safeReturnTo } from './return-to.js';

const STATE_TTL_SECONDS = 600;

export interface SsoDeps {
  config: AppConfig;
  db: ControlClient;
  verifier: SuiteAssertionVerifier | null;
  login: LoginService;
  sessions: SessionService;
  events: SecurityEventService;
  logger: Logger;
}

/**
 * Sign-in through the suite (suite rule: no login screen of our own).
 *  GET /api/auth/sso/start     -> redirect to the suite with state + nonce
 *  GET /api/auth/sso/callback  -> verify assertion, create session, redirect back
 */
export function registerSsoRoutes(api: ApiRouter, deps: SsoDeps): void {
  const { config } = deps;
  const appUrl = (path: string) => `${config.app.baseUrl}${path}`;
  const errorPage = (reason: string) => appUrl(`/auth/error?reason=${encodeURIComponent(reason)}`);

  api.endpoint({
    method: 'get',
    path: '/sso/start',
    summary: 'Start sign-in through Correm Suite',
    description:
      'Redirects the browser to the suite sign-in with a one-time state and nonce. In development mode (AUTH_MODE=dev) it redirects to the local development sign-in page instead.',
    tags: ['Authentication'],
    auth: 'none',
    query: z.object({ returnTo: z.string().max(512).optional() }),
    success: { status: 302, description: 'Redirect to the suite (or dev sign-in page)' },
    errors: [429, 503],
    handler: async (_req, { query }, res) => {
      const returnTo = safeReturnTo(query.returnTo);
      if (config.auth.mode === 'dev') {
        res.redirect(302, appUrl(`/dev/sign-in?returnTo=${encodeURIComponent(returnTo)}`));
        return undefined;
      }
      if (!config.suite.authorizeUrl) throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Sign-in is not configured.');
      const state = randomToken(32);
      const nonce = randomToken(32);
      await deps.db.ssoState.create({
        data: { stateHash: sha256Hex(state), nonce, returnTo, expiresAt: new Date(Date.now() + STATE_TTL_SECONDS * 1000) },
      });
      setHostCookie(res, SSO_STATE_COOKIE, state, { maxAgeSeconds: STATE_TTL_SECONDS, sameSite: 'Lax' });
      const target = new URL(config.suite.authorizeUrl);
      target.searchParams.set('app', config.app.id);
      target.searchParams.set('redirect_uri', appUrl('/api/auth/sso/callback'));
      target.searchParams.set('state', state);
      target.searchParams.set('nonce', nonce);
      res.redirect(302, target.toString());
      return undefined;
    },
  });

  api.endpoint({
    method: 'get',
    path: '/sso/callback',
    summary: 'Complete sign-in from Correm Suite',
    description:
      'Verifies the signed assertion (issuer, audience, expiry, nonce, single use) and the state bound to this browser, then creates a server-side session (__Host- cookie) and redirects to the requested page. Organisations without a seat are sent to the suite "No access" page; failures go to /auth/error.',
    tags: ['Authentication'],
    auth: 'none',
    query: z.object({ token: z.string().max(8192).optional(), state: z.string().max(128).optional() }),
    success: { status: 302, description: 'Redirect into the app, to the suite No-access page, or to /auth/error' },
    errors: [429],
    handler: async (req, { query }, res: Response) => {
      clearHostCookie(res, SSO_STATE_COOKIE);
      const reject = async (reason: string, redirectTo = errorPage('sso_failed')) => {
        await deps.events.record({ type: 'sso.callback_rejected', severity: 'warning', req, details: { reason } });
        res.redirect(302, redirectTo);
        return undefined;
      };

      if (!deps.verifier || config.auth.mode !== 'sso') return reject('sso_not_enabled');
      const { token, state } = query;
      if (!token || !state) return reject('missing_parameters');
      const cookieState = readCookie(req, SSO_STATE_COOKIE);
      if (!cookieState || !safeEqual(cookieState, state)) return reject('state_mismatch');

      const now = new Date();
      // Consume the state exactly once: the conditional update succeeds for one request only.
      const stateHash = sha256Hex(state);
      const consumed = await deps.db.ssoState.updateMany({
        where: { stateHash, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      const stateRow = consumed.count === 1 ? await deps.db.ssoState.findUnique({ where: { stateHash } }) : null;
      if (!stateRow) return reject('state_invalid_or_used');

      let assertion;
      try {
        assertion = await deps.verifier.verify(token, stateRow.nonce);
      } catch (err) {
        return reject(err instanceof SsoAssertionError ? err.reason : 'assertion_error');
      }
      const fresh = await deps.db.usedAssertion.createMany({
        data: [{ jti: assertion.jti, issuer: config.suite.issuer ?? '', expiresAt: assertion.expiresAt }],
        skipDuplicates: true,
      });
      if (fresh.count === 0) return reject('assertion_replayed');

      let outcome;
      try {
        outcome = await deps.login.complete(assertion, {
          authMethod: 'sso',
          ip: req.ip,
          userAgent: req.get('user-agent'),
          requestId: req.requestId,
        });
      } catch (err) {
        if (err instanceof AppError && err.status === 410) return reject('organisation_deleted', errorPage('organisation_deleted'));
        if (err instanceof AppError && err.status === 403) return reject('organisation_forbidden', errorPage('forbidden'));
        throw err;
      }
      if (outcome.kind === 'no_access') {
        res.redirect(302, config.suite.noAccessUrl ?? errorPage('no_access'));
        return undefined;
      }
      setHostCookie(res, SESSION_COOKIE, outcome.token, { maxAgeSeconds: deps.sessions.absoluteMaxAgeSeconds, sameSite: 'Lax' });
      res.redirect(302, appUrl(safeReturnTo(stateRow.returnTo)));
      return undefined;
    },
  });
}
