import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '../../src/common/security/crypto.js';
import { TestClient, resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;

beforeAll(async () => {
  rt = await startTestRuntime();
});

beforeEach(async () => {
  await resetDatabases(rt);
});

afterAll(async () => {
  await rt.close();
});

const SESSION_COOKIE = '__Host-cb_session';

describe('development sign-in and sessions', () => {
  it('sets a __Host- session cookie that is HttpOnly, Secure and SameSite=Lax', async () => {
    const client = new TestClient(rt.app);
    const res = await client.loginAs('admin', '9001');
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith(SESSION_COOKIE));
    expect(cookie).toMatch(/^__Host-cb_session=[A-Za-z0-9_-]{43}; Path=\/; Max-Age=43200; HttpOnly; Secure; SameSite=Lax$/);
  });

  it('stores only a hash of the session token', async () => {
    const client = new TestClient(rt.app);
    await client.loginAs('admin', '9001');
    const token = client.cookies.get(SESSION_COOKIE) ?? '';
    const { rows } = await rt.sql.query<{ token_hash: string }>('SELECT token_hash FROM sessions');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.token_hash).toBe(sha256Hex(token));
    expect(rows[0]?.token_hash).not.toContain(token);
  });

  it('provisions a dedicated, migrated database for the organisation on first sign-in', async () => {
    await new TestClient(rt.app).loginAs('admin', '9001');
    const { rows } = await rt.sql.query<{ id: string; status: string; db_name: string }>(
      "SELECT id, status, db_name FROM organisations WHERE platform_org_id = '9001'",
    );
    expect(rows[0]).toMatchObject({ status: 'active', db_name: `${rt.config.db.tenantPrefix}${rows[0]?.id ?? ''}` });
    const db = await rt.sql.query('SELECT 1 FROM pg_database WHERE datname = $1', [rows[0]?.db_name]);
    expect(db.rowCount).toBe(1);
  });

  it('GET /api/v1/me returns the user, organisation, role and permissions', async () => {
    const client = new TestClient(rt.app);
    await client.loginAs('accountant', '9001');
    const res = await client.get('/api/v1/me');
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      user: { id: 'dev-user-accountant', name: 'Arjun Accountant' },
      organisation: { id: '9001' },
      role: 'accountant',
      app: { id: 'correm-books', name: 'CORREM BOOKS' },
    });
    expect(res.body.data.permissions.accounting).toContain('create');
    expect(res.body.data.permissions.settings).toEqual(['view']);
  });

  it('records the sign-in in the organisation audit history and in security events', async () => {
    const client = new TestClient(rt.app);
    await client.loginAs('admin', '9001');
    const audit = await client.get('/api/v1/audit-logs');
    expect(audit.status).toBe(200);
    expect(audit.body.data[0]).toMatchObject({ action: 'session.created', entityType: 'session', actorUserId: 'dev-user-admin' });
    expect(audit.body.meta).toMatchObject({ page: 1, pageSize: 50, total: 1 });
    const { rows } = await rt.sql.query("SELECT 1 FROM security_events WHERE event_type = 'login.succeeded'");
    expect(rows).toHaveLength(1);
  });

  it('lists my active sessions and signs out another one remotely', async () => {
    const laptop = new TestClient(rt.app);
    const phone = new TestClient(rt.app);
    await laptop.loginAs('admin', '9001');
    await phone.loginAs('admin', '9001');
    const list = await laptop.get('/api/v1/sessions');
    expect(list.body.data).toHaveLength(2);
    const other = (list.body.data as { id: string; current: boolean }[]).find((s) => !s.current);
    expect(other).toBeDefined();
    const del = await laptop.delete(`/api/v1/sessions/${other?.id ?? ''}`);
    expect(del.status).toBe(204);
    expect((await phone.get('/api/v1/me')).status).toBe(401);
    expect((await laptop.get('/api/v1/me')).status).toBe(200);
  });

  it('cannot end a session that belongs to someone else', async () => {
    const admin = new TestClient(rt.app);
    const staff = new TestClient(rt.app);
    await admin.loginAs('admin', '9001');
    await staff.loginAs('staff', '9001');
    const staffSession = (await staff.get('/api/v1/sessions')).body.data[0].id as string;
    expect((await admin.delete(`/api/v1/sessions/${staffSession}`)).status).toBe(404);
    expect((await staff.get('/api/v1/me')).status).toBe(200);
  });

  it('logout revokes the session server-side, clears the cookie and points to the suite sign-out', async () => {
    const client = new TestClient(rt.app);
    await client.loginAs('admin', '9001');
    const stolen = client.cookies.get(SESSION_COOKIE) ?? '';
    const res = await client.post('/api/auth/logout');
    expect(res.status).toBe(200);
    expect(res.body.data.redirectTo).toBe(rt.config.suite.logoutUrl);
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
    // Replaying the old cookie value must not work.
    const replay = new TestClient(rt.app);
    replay.cookies.set(SESSION_COOKIE, stolen);
    expect((await replay.get('/api/v1/me')).status).toBe(401);
  });

  it('expires idle sessions and sessions past their absolute lifetime', async () => {
    const idle = new TestClient(rt.app);
    await idle.loginAs('admin', '9001');
    await rt.sql.query("UPDATE sessions SET idle_expires_at = now() - interval '1 second'");
    expect((await idle.get('/api/v1/me')).status).toBe(401);

    const old = new TestClient(rt.app);
    await old.loginAs('admin', '9001');
    await rt.sql.query(
      "UPDATE sessions SET idle_expires_at = now() - interval '1 second', absolute_expires_at = now() - interval '1 second' WHERE revoked_at IS NULL",
    );
    expect((await old.get('/api/v1/me')).status).toBe(401);
  });

  it('refuses unknown test users and users without a seat (no session is created)', async () => {
    const client = new TestClient(rt.app);
    expect((await client.post('/api/auth/dev/login', { user: 'nobody', organisation: '9001' })).status).toBe(404);
    const noSeat = await client.post('/api/auth/dev/login', { user: 'noseat', organisation: '9001' });
    expect(noSeat.status).toBe(403);
    expect(noSeat.body.error).toMatchObject({ code: 'NO_ACCESS', details: { reason: 'no_seat' } });
    expect(client.cookies.has(SESSION_COOKIE)).toBe(false);
  });
});
