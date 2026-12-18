import express, { Router, type Express, type Request } from 'express';
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { ApiRouter } from './common/http/endpoint.js';
import type { Logger } from './common/logging/logger.js';
import { apiNotFound, errorHandler } from './common/middleware/error-handler.js';
import { httpLogger, noStore, requestId } from './common/middleware/request-context.js';
import { corsAllowlist } from './common/security/cors.js';
import { csrfGuard } from './common/security/csrf.js';
import { apiSecurityHeaders } from './common/security/headers.js';
import { createRateLimiter } from './common/security/rate-limit.js';
import './common/types/express-augment.js';
import type { AppConfig } from './config/env.js';
import type { PrismaMigrator } from './database/migrations/prisma-migrator.js';
import type { ControlClient } from './database/prisma-client.js';
import type { TenantDatabaseManager } from './database/tenant-databases.js';
import { healthRouter } from './health/health.routes.js';
import { buildOpenApiDocument, createRegistry } from './openapi/registry.js';
import { registerDevAuthRoutes } from './platform/auth/dev-auth.routes.js';
import { LoginService } from './platform/auth/login.service.js';
import { registerLogoutRoute } from './platform/auth/logout.routes.js';
import { OrganisationLifecycleService } from './platform/organisation/organisation-lifecycle.service.js';
import type { OrganisationRepository } from './platform/organisation/organisation.repository.js';
import { registerSuiteLifecycleRoutes } from './platform/organisation/suite-lifecycle.routes.js';
import type { TenantProvisioner } from './platform/organisation/tenant-provisioner.js';
import { requireOrganisationAccess, requireSession } from './platform/permissions/access.middleware.js';
import type { PlatformAccessProvider } from './platform/seat-access/platform-access.js';
import { SeatAccessService } from './platform/seat-access/seat-access.service.js';
import { SecurityEventService } from './platform/security-events/security-events.service.js';
import { SESSION_COOKIE } from './platform/session/cookies.js';
import { SessionRepository } from './platform/session/session.repository.js';
import { SessionService } from './platform/session/session.service.js';
import { requireSuiteSignature } from './platform/signed-requests/require-signature.js';
import { SuiteAssertionVerifier } from './platform/sso/assertion.js';
import { registerSsoRoutes } from './platform/sso/sso.routes.js';
import { registerV1Modules } from './routes/index.js';

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  control: ControlClient;
  organisations: OrganisationRepository;
  tenants: TenantDatabaseManager;
  provisioner: TenantProvisioner;
  platformAccess: PlatformAccessProvider;
  controlMigrator: PrismaMigrator;
  tenantSchemaVersion: string;
  pingRedis: () => Promise<boolean>;
  /** Called after a successful state-changing /api/v1 request so new outbox events are delivered promptly. */
  onTenantWrite: (organisationId: number) => void;
}

export interface BuiltApp {
  app: Express;
  registry: OpenAPIRegistry;
  services: {
    sessions: SessionService;
    events: SecurityEventService;
    seats: SeatAccessService;
    login: LoginService;
    lifecycle: OrganisationLifecycleService;
  };
}

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Builds the gateway. All dependencies are passed in, so tests can build the
 * real application against a test database with fixture identities.
 */
export function createApp(deps: AppDependencies): BuiltApp {
  const { config, logger, control, tenants } = deps;
  const registry = createRegistry();

  const events = new SecurityEventService(control, logger);
  const sessions = new SessionService(new SessionRepository(control), {
    idleMinutes: config.auth.sessionIdleMinutes,
    absoluteHours: config.auth.sessionAbsoluteHours,
  });
  const seats = new SeatAccessService(
    control,
    deps.platformAccess,
    events,
    { recheckSeconds: config.auth.seatRecheckSeconds, graceSeconds: config.auth.seatGraceSeconds, noAccessUrl: config.suite.noAccessUrl },
    logger,
  );
  const login = new LoginService(control, deps.organisations, deps.provisioner, tenants, sessions, events, logger);
  const lifecycle = new OrganisationLifecycleService(
    control,
    deps.organisations,
    tenants,
    sessions,
    events,
    {
      adminUrl: config.db.controlUrl,
      dataDir: config.dataDir,
      appId: config.app.id,
      appVersion: config.app.version,
      tenantSchemaVersion: deps.tenantSchemaVersion,
    },
    logger,
  );
  const verifier =
    config.auth.mode === 'sso' && config.suite.issuer
      ? new SuiteAssertionVerifier({
          issuer: config.suite.issuer,
          audience: config.app.id,
          secret: config.suite.appSecret,
          jwksUrl: config.suite.jwksUrl,
        })
      : null;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.server.trustProxy);

  app.use(requestId());
  app.use(httpLogger(logger));
  app.use(apiSecurityHeaders(config));
  app.use(healthRouter({ config, controlMigrator: deps.controlMigrator, pingRedis: deps.pingRedis, logger }));

  app.use('/api', noStore());
  app.use('/api', corsAllowlist(config.cors.allowedOrigins));
  app.use(
    '/api',
    csrfGuard({
      appOrigin: config.app.origin,
      trustedOrigins: config.cors.allowedOrigins,
      exemptPathPrefixes: ['/public/suite/'],
      onReject: (req, reason) => {
        events.recordAsync({ type: 'csrf.rejected', severity: 'warning', req, details: { reason, path: req.originalUrl.split('?')[0] } });
      },
    }),
  );
  app.use(
    '/api',
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request).rawBody = buf;
      },
    }),
  );

  const limiter = (perMinute: number, key: 'ip' | 'session-or-ip', navigationRedirect?: string) =>
    createRateLimiter({ perMinute, key, sessionCookieName: SESSION_COOKIE, ...(navigationRedirect ? { navigationRedirect } : {}) });

  // /api/auth — sign-in through the suite, sign-out, development sign-in.
  const authRouter = Router();
  const authApi = new ApiRouter(authRouter, registry, '/api/auth');
  registerSsoRoutes(authApi, { config, db: control, verifier, login, sessions, events, logger });
  registerLogoutRoute(authApi, { config, sessions, events });
  if (config.auth.mode === 'dev') registerDevAuthRoutes(authApi, { config, login, sessions });
  // A rate-limited sign-in page load lands on the app's sign-in error page, not on raw JSON.
  app.use('/api/auth', limiter(config.rateLimit.authPerMinute, 'ip', `${config.app.baseUrl}/auth/error?reason=rate_limited`), authRouter);

  // /api/public/suite — signed calls from the platform only.
  const suiteRouter = Router();
  suiteRouter.use(
    requireSuiteSignature(control, events, {
      secret: config.suite.appSecret,
      maxSkewSeconds: config.suite.signatureMaxSkewSeconds,
      allowedApps: config.suite.trustedCallers,
    }),
  );
  registerSuiteLifecycleRoutes(new ApiRouter(suiteRouter, registry, '/api/public/suite'), { lifecycle });
  app.use('/api/public/suite', limiter(config.rateLimit.suitePerMinute, 'ip'), suiteRouter);

  // /api/v1 — business API: session → organisation → seat → role → organisation database.
  const v1 = Router();
  v1.use(requireSession(sessions));
  v1.use(requireOrganisationAccess({ seats, tenants, noAccessUrl: config.suite.noAccessUrl }));
  v1.use((req, res, next) => {
    if (MUTATING.has(req.method)) {
      res.on('finish', () => {
        if (res.statusCode < 400 && req.tenant) deps.onTenantWrite(req.tenant.organisation.id);
      });
    }
    next();
  });
  registerV1Modules(new ApiRouter(v1, registry, '/api/v1'), { config, sessions, events, logger });
  app.use('/api/v1', limiter(config.rateLimit.apiPerMinute, 'session-or-ip'), v1);

  if (!config.isProduction) {
    app.get('/api/docs/openapi.json', (_req, res) => {
      res.json(buildOpenApiDocument(registry, config));
    });
  }

  app.use(apiNotFound());
  app.use(errorHandler(logger));

  return { app, registry, services: { sessions, events, seats, login, lifecycle } };
}
