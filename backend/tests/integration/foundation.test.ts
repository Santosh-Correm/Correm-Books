import { readFileSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { databaseUrlFor, quoteDbName, runDatabaseDdl } from '../../src/database/ddl.js';
import { TestClient, resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let client: TestClient;

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  client = new TestClient(rt.app);
});

afterAll(async () => {
  await rt.close();
});

describe('health', () => {
  it('GET /health is 200 when the database is reachable and migrated', async () => {
    const res = await client.get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', app: 'correm-books' });
  });

  it('GET /health/live is 200', async () => {
    expect((await client.get('/health/live')).status).toBe(200);
  });

  it('GET /health is 503 when the database has not been migrated', async () => {
    const dbName = `${rt.config.db.tenantPrefix}test_health`;
    await runDatabaseDdl(rt.config.db.controlUrl, [`DROP DATABASE IF EXISTS ${quoteDbName(dbName)} WITH (FORCE)`, `CREATE DATABASE ${quoteDbName(dbName)}`]);
    const empty = await startTestRuntime({ DATABASE_URL: databaseUrlFor(rt.config.db.controlUrl, dbName) });
    try {
      const res = await request(empty.app).get('/health');
      expect(res.status).toBe(503);
      expect(res.body).toEqual({ status: 'unavailable', checks: { database: 'ok', migrations: 'pending', redis: 'ok' } });
    } finally {
      await empty.close();
      await runDatabaseDdl(rt.config.db.controlUrl, [`DROP DATABASE IF EXISTS ${quoteDbName(dbName)} WITH (FORCE)`]);
    }
  });
});

describe('API conventions', () => {
  it('unknown routes return the JSON error envelope with a request id', async () => {
    const res = await client.get('/api/v1/does-not-exist');
    // Unknown /api/v1 paths still require a session first: never reveal routes to anonymous callers.
    expect(res.status).toBe(401);
    const res2 = await client.get('/api/nothing-here');
    expect(res2.status).toBe(404);
    expect(res2.body.error).toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    expect(res2.body.error.requestId).toBe(res2.headers['x-request-id']);
  });

  it('echoes a well-formed X-Request-Id and replaces a malformed one', async () => {
    expect((await client.get('/health/live', { 'X-Request-Id': 'nginx-req-12345678' })).headers['x-request-id']).toBe('nginx-req-12345678');
    expect((await client.get('/health/live', { 'X-Request-Id': 'bad id <script>' })).headers['x-request-id']).not.toContain('<');
  });

  it('sends strict security headers and forbids caching of API responses', async () => {
    const res = await client.get('/api/nothing-here');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('answers malformed JSON with 400 and no internal details', async () => {
    const res = await request(rt.app)
      .post('/api/auth/dev/login')
      .set('X-App-Request', '1')
      .set('Content-Type', 'application/json')
      .send('{"user": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.(ts|js)/);
  });

  it('reports validation failures field by field', async () => {
    const res = await client.post('/api/auth/dev/login', { user: '' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    const paths = (res.body.error.details as { path: string }[]).map((d) => d.path);
    expect(paths).toEqual(expect.arrayContaining(['body.user', 'body.organisation']));
  });
});

describe('OpenAPI', () => {
  type Spec = { openapi: string; paths: Record<string, Record<string, { 'x-permission'?: string; security?: unknown[] }>> };
  const operations = (spec: Spec) =>
    Object.entries(spec.paths)
      .flatMap(([p, ops]) => Object.keys(ops).map((m) => `${m.toUpperCase()} ${p}`))
      .sort();

  it('serves the committed specification (docs/api/openapi.json is regenerated with every route change)', async () => {
    const res = await client.get('/api/docs/openapi.json');
    expect(res.status).toBe(200);
    const served = res.body as Spec;
    expect(served.openapi).toBe('3.1.0');
    const committed = JSON.parse(readFileSync(new URL('../../docs/api/openapi.json', import.meta.url), 'utf8')) as Spec;
    // A difference here means a route changed without `npm run docs:api`.
    expect(operations(served)).toEqual(operations(committed));
    expect(Object.keys(served.paths)).toEqual(
      expect.arrayContaining([
        '/api/auth/dev/fixtures',
        '/api/auth/dev/login',
        '/api/auth/logout',
        '/api/auth/sso/callback',
        '/api/auth/sso/start',
        '/api/public/suite/orgs/{id}/delete',
        '/api/public/suite/orgs/{id}/export',
        '/api/public/suite/orgs/{id}/summary',
        '/api/v1/audit-logs',
        '/api/v1/audit-logs/{id}',
        '/api/v1/me',
        '/api/v1/sessions',
        '/api/v1/sessions/{id}',
      ]),
    );
  });

  it('every organisation API declares the permission it checks, except an explicit list of member-level endpoints', async () => {
    const served = (await client.get('/api/docs/openapi.json')).body as Spec;
    // Available to every signed-in member with a seat: their own identity, sessions and preferences, and GST reference data.
    const memberLevel = [
      'GET /api/v1/me',
      'GET /api/v1/sessions',
      'DELETE /api/v1/sessions/{id}',
      'GET /api/v1/settings/preferences/me',
      'PUT /api/v1/settings/preferences/me',
      'GET /api/v1/gst/states',
      'POST /api/v1/gst/gstin-check',
    ].sort();
    const untagged = Object.entries(served.paths)
      .filter(([p]) => p.startsWith('/api/v1/'))
      .flatMap(([p, ops]) => Object.entries(ops).filter(([, op]) => !op['x-permission']).map(([m]) => `${m.toUpperCase()} ${p}`))
      .sort();
    expect(untagged).toEqual(memberLevel);
    for (const [p, ops] of Object.entries(served.paths)) {
      if (!p.startsWith('/api/v1/')) continue;
      for (const op of Object.values(ops)) expect(op.security?.length, p).toBeGreaterThan(0);
    }
  });
});
