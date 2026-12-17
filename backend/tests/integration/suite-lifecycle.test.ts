import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUITE_TEST_ENV, TestClient, resetDatabases, signedHeaders, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let alpha: TestClient;
let beta: TestClient;
let alphaId: number;

beforeAll(async () => {
  rt = await startTestRuntime({ SUITE_APP_SECRET: SUITE_TEST_ENV.SUITE_APP_SECRET, SUITE_TRUSTED_CALLERS: 'platform' });
  await resetDatabases(rt);
  alpha = new TestClient(rt.app);
  beta = new TestClient(rt.app);
  await alpha.loginAs('admin', '9001');
  await alpha.loginAs('accountant', '9001');
  await beta.loginAs('beta-admin', '9002');
  const { rows } = await rt.sql.query<{ id: string }>("SELECT id FROM organisations WHERE platform_org_id = '9001'");
  alphaId = Number(rows[0]?.id);
});

afterAll(async () => {
  await rt.close();
});

const signedGet = (p: string, opts: Parameters<typeof signedHeaders>[2] = {}) =>
  request(rt.app).get(p).set(signedHeaders('GET', p, opts));
const signedDelete = (p: string) => request(rt.app).delete(p).set(signedHeaders('DELETE', p));

describe('signed platform requests', () => {
  const p = '/api/public/suite/orgs/9001/summary';

  it('rejects unsigned requests', async () => {
    const res = await request(rt.app).get(p);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SIGNATURE_INVALID');
  });

  it('rejects a wrong secret, a stale timestamp and an untrusted caller', async () => {
    expect((await signedGet(p, { secret: 'z'.repeat(48) })).status).toBe(401);
    expect((await signedGet(p, { timestamp: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401);
    expect((await signedGet(p, { appId: 'some-other-app' })).status).toBe(401);
  });

  it('rejects a replayed request (same nonce)', async () => {
    const headers = signedHeaders('GET', p, { nonce: 'replay-nonce-0000000001' });
    expect((await request(rt.app).get(p).set(headers)).status).toBe(200);
    expect((await request(rt.app).get(p).set(headers)).status).toBe(401);
  });

  it('does not treat signed routes as browser requests (no CSRF header needed for DELETE)', async () => {
    const res = await signedDelete('/api/public/suite/orgs/unknown-org/delete');
    expect(res.status).toBe(404);
  });
});

describe('organisation summary and export', () => {
  it('summarises row counts and files', async () => {
    const res = await signedGet('/api/public/suite/orgs/9001/summary');
    expect(res.status).toBe(200);
    expect(res.body.data.organisation).toMatchObject({ id: '9001', status: 'active' });
    expect(res.body.data.data.tables).toMatchObject({ org_identity: 1, audit_log: 2 });
    expect(res.body.data.data.files).toEqual({ count: 0, bytes: 0 });
  });

  it('exports a complete NDJSON snapshot', async () => {
    const res = await signedGet('/api/public/suite/orgs/9001/export').buffer(true).parse((r, cb) => {
      let data = '';
      r.on('data', (chunk: Buffer) => {
        data += chunk.toString('utf8');
      });
      r.on('end', () => {
        cb(null, data);
      });
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('application/x-ndjson');
    const lines = (res.body as string).trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({ type: 'manifest', format: 'correm-books-organisation-export', formatVersion: 1 });
    const end = lines.at(-1) as { type: string; rowCounts: Record<string, number> };
    expect(end.type).toBe('end');
    const rows = lines.filter((l) => l.type === 'row') as { table: string; data: Record<string, unknown> }[];
    for (const [table, n] of Object.entries(end.rowCounts)) expect(rows.filter((r) => r.table === table)).toHaveLength(n);
    expect(rows.find((r) => r.table === 'org_identity')?.data).toMatchObject({ platform_org_id: '9001' });
    expect(rows.some((r) => r.table === 'audit_log' && r.data.actor_user_id === 'dev-user-beta-admin')).toBe(false);
  });

  it('returns 404 for an organisation it has never seen', async () => {
    expect((await signedGet('/api/public/suite/orgs/77777/summary')).status).toBe(404);
  });
});

describe('organisation delete', () => {
  it('deletes only the requested organisation, then answers 410', async () => {
    const filesDir = path.join(rt.config.dataDir, 'orgs', String(alphaId));
    await mkdir(filesDir, { recursive: true });
    await writeFile(path.join(filesDir, 'receipt.pdf'), 'pretend pdf');

    const res = await signedDelete('/api/public/suite/orgs/9001/delete');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ deleted: true, organisationId: '9001', summary: { files: { count: 1 } } });

    // Database and files are gone; the other organisation is untouched.
    const dbs = await rt.sql.query<{ datname: string }>('SELECT datname FROM pg_database WHERE left(datname, length($1)) = $1', [
      rt.config.db.tenantPrefix,
    ]);
    expect(dbs.rows.map((r) => r.datname)).toEqual([expect.not.stringMatching(new RegExp(`_${String(alphaId)}$`))]);
    expect(existsSync(filesDir)).toBe(false);
    expect((await beta.get('/api/v1/me')).status).toBe(200);

    // Sessions were revoked; signing in again and every platform route report 410.
    expect((await alpha.get('/api/v1/me')).status).toBe(401);
    const again = await new TestClient(rt.app).post('/api/auth/dev/login', { user: 'admin', organisation: '9001' });
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe('ORGANISATION_DELETED');
    expect((await signedGet('/api/public/suite/orgs/9001/summary')).status).toBe(410);
    expect((await signedGet('/api/public/suite/orgs/9001/export')).status).toBe(410);
    expect((await signedDelete('/api/public/suite/orgs/9001/delete')).status).toBe(410);

    // A deletion record (counts only) and a critical security event remain.
    const { rows } = await rt.sql.query<{ completed_at: Date | null; summary: { tables: Record<string, number> } }>(
      'SELECT completed_at, summary FROM organisation_deletions',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.completed_at).not.toBeNull();
    expect(rows[0]?.summary.tables.audit_log).toBe(2);
    const ev = await rt.sql.query("SELECT severity FROM security_events WHERE event_type = 'organisation.deleted'");
    expect(ev.rows).toEqual([{ severity: 'critical' }]);
  });
});
