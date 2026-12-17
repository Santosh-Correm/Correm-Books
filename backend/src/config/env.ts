import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/**
 * Environment configuration.
 *
 * Every setting is validated at start-up; the process refuses to start with an
 * unsafe or incomplete configuration instead of failing later at request time.
 * See docs/security/SECURITY_DESIGN.md §2 for the production rules enforced here.
 */

const csv = z
  .string()
  .default('')
  .transform((s) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter((x) => x.length > 0),
  );

const intFromEnv = (min: number, max: number, def: number) => z.coerce.number().int().min(min).max(max).default(def);

const postgresUrl = z
  .string()
  .regex(/^postgres(ql)?:\/\/[^\s]+$/, 'must be a postgres:// connection URL');

const httpUrl = z.url({ protocol: /^https?$/ });

const redisUrl = z.string().regex(/^rediss?:\/\/[^\s]+$/, 'must be a redis:// or rediss:// URL');

/** `<kid>:<base64 of 32 random bytes>` */
const encryptionKey = z
  .string()
  .regex(/^[a-z0-9]{1,16}:[A-Za-z0-9+/_-]{43}=?$/, 'must be "<key-id>:<base64 32-byte key>"');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: intFromEnv(1, 65535, 4100),
  APP_ID: z
    .string()
    .regex(/^[a-z0-9-]{3,40}$/)
    .default('correm-books'),
  APP_NAME: z.string().min(1).default('CORREM BOOKS'),
  APP_BASE_URL: httpUrl,
  TRUST_PROXY: intFromEnv(0, 5, 0),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  LOG_PRETTY: z.enum(['true', 'false']).default('false'),

  DATABASE_URL: postgresUrl,
  TENANT_DB_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,20}$/)
    .default('cb_t_'),
  TENANT_POOL_SIZE: intFromEnv(1, 50, 5),
  TENANT_POOL_MAX_ACTIVE: intFromEnv(1, 1000, 40),
  TENANT_POOL_IDLE_MS: intFromEnv(10_000, 3_600_000, 300_000),
  DB_STATEMENT_TIMEOUT_MS: intFromEnv(1_000, 600_000, 30_000),
  /** Upper bound for one interactive database transaction (Prisma's default of 5 s is too short for postings). */
  DB_TRANSACTION_TIMEOUT_MS: intFromEnv(1_000, 300_000, 30_000),
  DB_TRANSACTION_MAX_WAIT_MS: intFromEnv(100, 60_000, 10_000),
  /** Queries slower than this are logged (SQL text only, never parameters). */
  DB_SLOW_QUERY_MS: intFromEnv(10, 600_000, 500),
  /** Migration tooling only: scratch database Prisma uses to diff migrations. */
  SHADOW_DATABASE_URL: postgresUrl.optional(),

  REDIS_URL: redisUrl,
  REDIS_KEY_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_-]{0,30}$/)
    .default('cb'),
  OUTBOX_BATCH_SIZE: intFromEnv(1, 1000, 50),
  OUTBOX_MAX_ATTEMPTS: intFromEnv(1, 100, 10),
  /** An event locked longer than this by a crashed worker is handed out again. */
  OUTBOX_LEASE_SECONDS: intFromEnv(10, 3600, 300),
  JOB_CONCURRENCY: intFromEnv(1, 64, 4),
  DATA_DIR: z.string().min(1).default('.local/data'),
  /** Largest file one attachment upload may carry (bytes). */
  ATTACHMENT_MAX_BYTES: intFromEnv(1024, 25 * 1024 * 1024, 10 * 1024 * 1024),

  AUTH_MODE: z.enum(['sso', 'dev']).default('sso'),
  SUITE_ISSUER: z.string().min(1).optional(),
  SUITE_SSO_AUTHORIZE_URL: httpUrl.optional(),
  SUITE_SSO_JWKS_URL: httpUrl.optional(),
  SUITE_PLATFORM_URL: httpUrl.optional(),
  SUITE_NO_ACCESS_URL: httpUrl.optional(),
  SUITE_LOGOUT_URL: httpUrl.optional(),
  SUITE_APP_SECRET: z.string().min(32, 'must be at least 32 characters').optional(),
  SUITE_FRAME_ORIGINS: csv,
  SUITE_BUBBLE_ORIGIN: httpUrl.optional(),
  SUITE_SIGNATURE_MAX_SKEW_SECONDS: intFromEnv(10, 900, 300),
  /** App ids allowed to call the signed /api/public/suite routes. */
  SUITE_TRUSTED_CALLERS: z
    .string()
    .default('platform')
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),

  SESSION_IDLE_MINUTES: intFromEnv(5, 24 * 60, 30),
  SESSION_ABSOLUTE_HOURS: intFromEnv(1, 24 * 7, 12),
  SEAT_RECHECK_SECONDS: intFromEnv(0, 3600, 300),
  SEAT_GRACE_SECONDS: intFromEnv(0, 24 * 3600, 900),

  DATA_ENCRYPTION_KEY: encryptionKey,
  DATA_ENCRYPTION_PREVIOUS_KEYS: csv,

  RATE_LIMIT_AUTH_PER_MINUTE: intFromEnv(1, 10_000, 30),
  RATE_LIMIT_API_PER_MINUTE: intFromEnv(1, 100_000, 600),
  RATE_LIMIT_SUITE_PER_MINUTE: intFromEnv(1, 10_000, 60),
  /**
   * Origins allowed to call the API cross-origin with credentials. Empty (the
   * default) means none: the frontend is served from the same origin.
   */
  CORS_ALLOWED_ORIGINS: csv,

  TEST_PAYMENTS_BLOCKED_ORGS: csv,
  /** Organisations that must never be used for testing (company orgs). */
  PROTECTED_ORG_IDS: z
    .string()
    .default('15,2')
    .transform((s) =>
      s
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean),
    ),
});

export type RawEnv = z.infer<typeof EnvSchema>;

const PLACEHOLDER = /change-?me|replace-?me|example-secret|placeholder/i;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.toLowerCase());
}

/** Cross-field rules. Each returns a list of human-readable problems. */
function unsafeSettings(env: RawEnv): string[] {
  const problems: string[] = [];
  const isProd = env.NODE_ENV === 'production';

  if (env.AUTH_MODE === 'dev') {
    if (isProd) problems.push('AUTH_MODE=dev is forbidden when NODE_ENV=production');
    const appHost = new URL(env.APP_BASE_URL).hostname;
    if (!isLoopbackHost(appHost)) {
      problems.push('AUTH_MODE=dev requires APP_BASE_URL on localhost (development sign-in must never be reachable remotely)');
    }
    if (!isLoopbackHost(env.HOST)) {
      problems.push('AUTH_MODE=dev requires HOST to be a loopback address');
    }
  }

  if (env.AUTH_MODE === 'sso') {
    const required = [
      'SUITE_ISSUER',
      'SUITE_SSO_AUTHORIZE_URL',
      'SUITE_PLATFORM_URL',
      'SUITE_NO_ACCESS_URL',
      'SUITE_LOGOUT_URL',
      'SUITE_APP_SECRET',
    ] as const;
    for (const key of required) {
      if (!env[key]) problems.push(`${key} is required when AUTH_MODE=sso`);
    }
  }

  if (isProd) {
    if (!env.APP_BASE_URL.startsWith('https://')) problems.push('APP_BASE_URL must use https in production');
    if (env.TRUST_PROXY < 1) problems.push('TRUST_PROXY must be >= 1 in production (the app runs behind Nginx)');
    if (env.LOG_PRETTY === 'true') problems.push('LOG_PRETTY must be false in production');
    for (const origin of env.CORS_ALLOWED_ORIGINS) {
      if (!origin.startsWith('https://')) problems.push(`CORS_ALLOWED_ORIGINS entry ${origin} must use https in production`);
    }
    for (const [key, value] of [
      ['SUITE_APP_SECRET', env.SUITE_APP_SECRET],
      ['DATA_ENCRYPTION_KEY', env.DATA_ENCRYPTION_KEY],
      ['DATABASE_URL', env.DATABASE_URL],
      ['REDIS_URL', env.REDIS_URL],
    ] as const) {
      if (value && PLACEHOLDER.test(value)) problems.push(`${key} still contains a placeholder value`);
    }
  }
  return problems;
}

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n - ${problems.join('\n - ')}`);
    this.name = 'ConfigError';
  }
}

function readPackageVersion(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // src/config -> backend/package.json ; dist/config -> backend/package.json
  const pkgPath = path.resolve(here, '..', '..', 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
  return pkg.version ?? '0.0.0';
}

export interface AppConfig {
  env: RawEnv['NODE_ENV'];
  isProduction: boolean;
  isTest: boolean;
  app: { id: string; name: string; version: string; baseUrl: string; origin: string };
  server: { host: string; port: number; trustProxy: number };
  log: { level: RawEnv['LOG_LEVEL']; pretty: boolean };
  db: {
    controlUrl: string;
    tenantPrefix: string;
    tenantPoolSize: number;
    tenantPoolMaxActive: number;
    tenantPoolIdleMs: number;
    statementTimeoutMs: number;
    transactionTimeoutMs: number;
    transactionMaxWaitMs: number;
    slowQueryMs: number;
    shadowUrl: string | undefined;
  };
  redis: { url: string; keyPrefix: string };
  outbox: { batchSize: number; maxAttempts: number; leaseSeconds: number };
  jobs: { concurrency: number };
  cors: { allowedOrigins: string[] };
  dataDir: string;
  attachments: { maxBytes: number };
  auth: {
    mode: 'sso' | 'dev';
    sessionIdleMinutes: number;
    sessionAbsoluteHours: number;
    seatRecheckSeconds: number;
    seatGraceSeconds: number;
  };
  suite: {
    issuer: string | undefined;
    authorizeUrl: string | undefined;
    jwksUrl: string | undefined;
    platformUrl: string | undefined;
    noAccessUrl: string | undefined;
    logoutUrl: string | undefined;
    appSecret: string | undefined;
    frameOrigins: string[];
    bubbleOrigin: string | undefined;
    signatureMaxSkewSeconds: number;
    trustedCallers: string[];
  };
  encryption: { activeKey: string; previousKeys: string[] };
  rateLimit: { authPerMinute: number; apiPerMinute: number; suitePerMinute: number };
  payments: { testPaymentsBlockedOrgs: string[] };
  protectedOrgIds: string[];
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`));
  }
  const env = parsed.data;
  const problems = unsafeSettings(env);
  if (problems.length > 0) throw new ConfigError(problems);

  const baseUrl = env.APP_BASE_URL.replace(/\/+$/, '');
  return {
    env: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    isTest: env.NODE_ENV === 'test',
    app: { id: env.APP_ID, name: env.APP_NAME, version: readPackageVersion(), baseUrl, origin: new URL(baseUrl).origin },
    server: { host: env.HOST, port: env.PORT, trustProxy: env.TRUST_PROXY },
    log: { level: env.LOG_LEVEL, pretty: env.LOG_PRETTY === 'true' },
    db: {
      controlUrl: env.DATABASE_URL,
      tenantPrefix: env.TENANT_DB_PREFIX,
      tenantPoolSize: env.TENANT_POOL_SIZE,
      tenantPoolMaxActive: env.TENANT_POOL_MAX_ACTIVE,
      tenantPoolIdleMs: env.TENANT_POOL_IDLE_MS,
      statementTimeoutMs: env.DB_STATEMENT_TIMEOUT_MS,
      transactionTimeoutMs: env.DB_TRANSACTION_TIMEOUT_MS,
      transactionMaxWaitMs: env.DB_TRANSACTION_MAX_WAIT_MS,
      slowQueryMs: env.DB_SLOW_QUERY_MS,
      shadowUrl: env.SHADOW_DATABASE_URL,
    },
    redis: { url: env.REDIS_URL, keyPrefix: env.REDIS_KEY_PREFIX },
    outbox: { batchSize: env.OUTBOX_BATCH_SIZE, maxAttempts: env.OUTBOX_MAX_ATTEMPTS, leaseSeconds: env.OUTBOX_LEASE_SECONDS },
    jobs: { concurrency: env.JOB_CONCURRENCY },
    cors: { allowedOrigins: env.CORS_ALLOWED_ORIGINS },
    dataDir: path.resolve(env.DATA_DIR),
    attachments: { maxBytes: env.ATTACHMENT_MAX_BYTES },
    auth: {
      mode: env.AUTH_MODE,
      sessionIdleMinutes: env.SESSION_IDLE_MINUTES,
      sessionAbsoluteHours: env.SESSION_ABSOLUTE_HOURS,
      seatRecheckSeconds: env.SEAT_RECHECK_SECONDS,
      seatGraceSeconds: env.SEAT_GRACE_SECONDS,
    },
    suite: {
      issuer: env.SUITE_ISSUER,
      authorizeUrl: env.SUITE_SSO_AUTHORIZE_URL,
      jwksUrl: env.SUITE_SSO_JWKS_URL,
      platformUrl: env.SUITE_PLATFORM_URL?.replace(/\/+$/, ''),
      noAccessUrl: env.SUITE_NO_ACCESS_URL,
      logoutUrl: env.SUITE_LOGOUT_URL,
      appSecret: env.SUITE_APP_SECRET,
      frameOrigins: env.SUITE_FRAME_ORIGINS,
      bubbleOrigin: env.SUITE_BUBBLE_ORIGIN,
      signatureMaxSkewSeconds: env.SUITE_SIGNATURE_MAX_SKEW_SECONDS,
      trustedCallers: env.SUITE_TRUSTED_CALLERS,
    },
    encryption: { activeKey: env.DATA_ENCRYPTION_KEY, previousKeys: env.DATA_ENCRYPTION_PREVIOUS_KEYS },
    rateLimit: {
      authPerMinute: env.RATE_LIMIT_AUTH_PER_MINUTE,
      apiPerMinute: env.RATE_LIMIT_API_PER_MINUTE,
      suitePerMinute: env.RATE_LIMIT_SUITE_PER_MINUTE,
    },
    payments: { testPaymentsBlockedOrgs: env.TEST_PAYMENTS_BLOCKED_ORGS },
    protectedOrgIds: env.PROTECTED_ORG_IDS,
  };
}

/** Loads `.env` for local runs (never in production containers, which get real env vars). */
export function loadDotEnvIfPresent(file = '.env'): void {
  if (process.env.NODE_ENV === 'production') return;
  try {
    process.loadEnvFile(file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}
