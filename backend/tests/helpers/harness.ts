import { rm } from 'node:fs/promises';
import type { Express } from 'express';
import { SignJWT } from 'jose';
import pg from 'pg';
import { pino } from 'pino';
import request from 'supertest';
import { randomToken } from '../../src/common/security/crypto.js';
import { loadConfig } from '../../src/config/env.js';
import { quoteDbName, runDatabaseDdl } from '../../src/database/ddl.js';
import { FixturePlatformAccessProvider } from '../../src/platform/auth/dev-fixtures.js';
import { signRequest } from '../../src/platform/signed-requests/signing.js';
import { createRuntime, type Runtime } from '../../src/runtime.js';
import { assertTestDatabase } from './safety.js';

export const SUITE_TEST_ENV = {
  SUITE_ISSUER: 'https://suite.example.test',
  SUITE_SSO_AUTHORIZE_URL: 'https://suite.example.test/sso/authorize',
  SUITE_PLATFORM_URL: 'https://suite.example.test',
  SUITE_NO_ACCESS_URL: 'https://suite.example.test/no-access',
  SUITE_LOGOUT_URL: 'https://suite.example.test/logout',
  SUITE_APP_SECRET: 'test-only-app-secret-0123456789abcdef0123456789',
  SUITE_TRUSTED_CALLERS: 'platform',
} as const;

export interface TestRuntime extends Runtime {
  platform: FixturePlatformAccessProvider;
  /** Plain SQL access to the control database for assertions. */
  sql: pg.Pool;
}

/**
 * Generous limits so that suites making many requests do not trip them;
 * rate limiting itself is tested with explicit low limits.
 */
const TEST_RATE_LIMITS = { RATE_LIMIT_AUTH_PER_MINUTE: '10000', RATE_LIMIT_API_PER_MINUTE: '100000', RATE_LIMIT_SUITE_PER_MINUTE: '10000' };

export async function startTestRuntime(env: Record<string, string> = {}, opts: { nudgeOutbox?: boolean } = {}): Promise<TestRuntime> {
  const config = loadConfig({ ...process.env, ...TEST_RATE_LIMITS, ...env, NODE_ENV: 'test' });
  assertTestDatabase(config.db.controlUrl, config.db.tenantPrefix);
  const platform = new FixturePlatformAccessProvider();
  const runtime = await createRuntime(config, {
    logger: pino({ level: process.env['TEST_LOG_LEVEL'] ?? 'silent' }),
    platformAccess: platform,
    nudgeOutbox: opts.nudgeOutbox ?? false,
  });
  const sql = new pg.Pool({ connectionString: config.db.controlUrl, max: 2 });
  return {
    ...runtime,
    platform,
    sql,
    close: async () => {
      await runtime.close();
      await sql.end();
    },
  };
}

const CONTROL_TABLES = [
  'organisation_deletions',
  'security_events',
  'signed_request_nonces',
  'used_assertions',
  'sso_states',
  'sessions',
  'memberships',
  'users',
  'organisations',
];

/** Drops every test tenant database and empties the control tables. */
export async function resetDatabases(rt: TestRuntime): Promise<void> {
  assertTestDatabase(rt.config.db.controlUrl, rt.config.db.tenantPrefix);
  await rt.tenants.closeAll();
  const prefix = rt.config.db.tenantPrefix;
  const { rows } = await rt.sql.query<{ datname: string }>('SELECT datname FROM pg_database WHERE left(datname, length($1)) = $1', [prefix]);
  await runDatabaseDdl(
    rt.config.db.controlUrl,
    rows.map(({ datname }) => `DROP DATABASE IF EXISTS ${quoteDbName(datname)} WITH (FORCE)`),
  );
  await rt.services.events.flush();
  await rt.sql.query(`TRUNCATE ${CONTROL_TABLES.join(', ')} RESTART IDENTITY CASCADE`);
  await rm(rt.config.dataDir, { recursive: true, force: true });
}

type Headers = Record<string, string>;

/**
 * Supertest wrapper with its own cookie jar. (Supertest's agent will not send
 * Secure cookies over plain HTTP, and every cookie this app sets is Secure.)
 * Mutations carry X-App-Request: 1 like the real frontend, unless disabled.
 */
export class TestClient {
  readonly cookies = new Map<string, string>();

  constructor(private readonly app: Express) {}

  private cookieHeader(): string {
    return [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  private capture(res: request.Response): request.Response {
    const raw = res.headers['set-cookie'] as unknown;
    const list = Array.isArray(raw) ? (raw as string[]) : typeof raw === 'string' ? [raw] : [];
    for (const line of list) {
      const [pair = '', ...attrs] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const cleared = attrs.some((a) => a.trim().toLowerCase() === 'max-age=0');
      if (cleared || value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return res;
  }

  private prepare(test: request.Test, headers: Headers, csrf: boolean): request.Test {
    if (this.cookies.size > 0) void test.set('Cookie', this.cookieHeader());
    if (csrf) void test.set('X-App-Request', '1');
    for (const [k, v] of Object.entries(headers)) void test.set(k, v);
    return test;
  }

  async get(path: string, headers: Headers = {}): Promise<request.Response> {
    return this.capture(await this.prepare(request(this.app).get(path), headers, false).redirects(0));
  }

  /** GET a binary response (downloads): the body is collected as a Buffer. */
  async getBinary(path: string): Promise<request.Response> {
    const t = this.prepare(request(this.app).get(path), {}, false)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          done(null, Buffer.concat(chunks));
        });
      });
    return this.capture(await t);
  }

  async post(path: string, body?: unknown, opts: { headers?: Headers; csrf?: boolean } = {}): Promise<request.Response> {
    const t = this.prepare(request(this.app).post(path), opts.headers ?? {}, opts.csrf ?? true);
    return this.capture(await (body === undefined ? t : t.send(body as object)));
  }

  async put(path: string, body?: unknown, opts: { headers?: Headers; csrf?: boolean } = {}): Promise<request.Response> {
    const t = this.prepare(request(this.app).put(path), opts.headers ?? {}, opts.csrf ?? true);
    return this.capture(await (body === undefined ? t : t.send(body as object)));
  }

  async delete(path: string, opts: { headers?: Headers; csrf?: boolean } = {}): Promise<request.Response> {
    return this.capture(await this.prepare(request(this.app).delete(path), opts.headers ?? {}, opts.csrf ?? true));
  }

  /** Development sign-in as a fixture user (AUTH_MODE=dev runtimes only). */
  async loginAs(user: string, organisation: string): Promise<request.Response> {
    const res = await this.post('/api/auth/dev/login', { user, organisation });
    if (res.status !== 200) throw new Error(`dev login ${user}@${organisation} failed: ${String(res.status)} ${JSON.stringify(res.body)}`);
    return res;
  }
}

export interface AssertionClaims {
  sub: string;
  email: string;
  name: string;
  org_id: string;
  org_name: string;
  role: string;
  seat: boolean;
  nonce: string;
}

/** Mints an SSO assertion the way the platform is assumed to (HS256, app secret). */
export async function mintAssertion(
  claims: Partial<AssertionClaims> & { nonce: string },
  /** expiresIn: a span like "2m", or an absolute epoch-seconds number. */
  opts: { secret?: string; issuer?: string; audience?: string; jti?: string; expiresIn?: string | number; issuedAt?: number } = {},
): Promise<string> {
  const full: AssertionClaims = {
    sub: 'dev-user-admin',
    email: 'admin@alpha.example.test',
    name: 'Asha Admin',
    org_id: '9001',
    org_name: 'Alpha Traders (test organisation)',
    role: 'admin',
    seat: true,
    ...claims,
  };
  const { sub, ...rest } = full;
  return new SignJWT({ ...rest })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(opts.issuer ?? SUITE_TEST_ENV.SUITE_ISSUER)
    .setAudience(opts.audience ?? 'correm-books')
    .setSubject(sub)
    .setJti(opts.jti ?? randomToken(16))
    .setIssuedAt(opts.issuedAt)
    .setExpirationTime(opts.expiresIn ?? '2m')
    .sign(new TextEncoder().encode(opts.secret ?? SUITE_TEST_ENV.SUITE_APP_SECRET));
}

/** Headers for a signed platform → app call. */
export function signedHeaders(
  method: string,
  pathWithQuery: string,
  opts: { body?: string; appId?: string; secret?: string; timestamp?: number; nonce?: string } = {},
): Record<string, string> {
  return signRequest(opts.secret ?? SUITE_TEST_ENV.SUITE_APP_SECRET, {
    appId: opts.appId ?? 'platform',
    method,
    pathWithQuery,
    body: opts.body ?? '',
    ...(opts.timestamp !== undefined ? { timestamp: opts.timestamp } : {}),
    ...(opts.nonce !== undefined ? { nonce: opts.nonce } : {}),
  });
}
