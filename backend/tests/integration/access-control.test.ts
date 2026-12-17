import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestClient, resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;

// Re-check the seat with the platform on every request so changes are visible immediately.
beforeAll(async () => {
  rt = await startTestRuntime({ SEAT_RECHECK_SECONDS: '0', SEAT_GRACE_SECONDS: '900' });
});

beforeEach(async () => {
  rt.platform.reset();
  await resetDatabases(rt);
});

afterAll(async () => {
  await rt.close();
});

async function events(type: string): Promise<Record<string, unknown>[]> {
  await rt.services.events.flush();
  const { rows } = await rt.sql.query<{ details: Record<string, unknown> }>(
    'SELECT details FROM security_events WHERE event_type = $1 ORDER BY id',
    [type],
  );
  return rows.map((r) => r.details);
}

describe('authentication on every protected request', () => {
  it.each(['/api/v1/me', '/api/v1/audit-logs', '/api/v1/audit-logs/1', '/api/v1/sessions'])('%s without a session is 401, never data', async (path) => {
    const res = await new TestClient(rt.app).get(path);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'UNAUTHENTICATED', message: 'Sign-in required.', details: null, requestId: expect.any(String) },
    });
  });

  it('a forged session cookie is 401', async () => {
    const client = new TestClient(rt.app);
    client.cookies.set('__Host-cb_session', 'A'.repeat(43));
    expect((await client.get('/api/v1/me')).status).toBe(401);
  });
});

describe('CSRF protection for state-changing requests', () => {
  let client: TestClient;
  beforeEach(async () => {
    client = new TestClient(rt.app);
    await client.loginAs('admin', '9001');
  });

  it('rejects a mutation with neither Origin nor X-App-Request', async () => {
    const res = await client.delete(`/api/v1/sessions/${randomUUID()}`, { csrf: false });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_REJECTED');
  });

  it('rejects a foreign Origin even with X-App-Request', async () => {
    const res = await client.post('/api/auth/logout', undefined, { headers: { Origin: 'https://evil.example' } });
    expect(res.status).toBe(403);
    expect((await client.get('/api/v1/me')).status).toBe(200);
  });

  it('rejects requests another suite app makes from the browser (Sec-Fetch-Site: same-site)', async () => {
    const res = await client.post('/api/auth/logout', undefined, { headers: { 'Sec-Fetch-Site': 'same-site' } });
    expect(res.status).toBe(403);
  });

  it('accepts a same-origin request', async () => {
    const res = await client.post('/api/auth/logout', undefined, {
      csrf: false,
      headers: { Origin: 'http://localhost:5173', 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(res.status).toBe(200);
  });

  it('records each rejection as a security event', async () => {
    await client.delete(`/api/v1/sessions/${randomUUID()}`, { csrf: false });
    await client.post('/api/auth/logout', undefined, { headers: { Origin: 'https://evil.example' } });
    expect((await events('csrf.rejected')).map((d) => d.reason)).toEqual(['missing_origin_and_app_header', 'foreign_origin']);
  });
});

describe('role permissions are enforced in the backend', () => {
  it('a viewer cannot read the audit log, and the denial is recorded', async () => {
    const viewer = new TestClient(rt.app);
    await viewer.loginAs('viewer', '9001');
    const res = await viewer.get('/api/v1/audit-logs');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
    expect(await events('access.denied')).toEqual([expect.objectContaining({ resource: 'audit', action: 'view', role: 'viewer' })]);
  });

  it('staff cannot read the audit log; accountant and admin can', async () => {
    const staff = new TestClient(rt.app);
    await staff.loginAs('staff', '9001');
    expect((await staff.get('/api/v1/audit-logs')).status).toBe(403);
    for (const user of ['accountant', 'admin']) {
      const c = new TestClient(rt.app);
      await c.loginAs(user, '9001');
      expect((await c.get('/api/v1/audit-logs')).status).toBe(200);
    }
  });

  it('a role change on the platform takes effect on the next request', async () => {
    const accountant = new TestClient(rt.app);
    await accountant.loginAs('accountant', '9001');
    expect((await accountant.get('/api/v1/audit-logs')).status).toBe(200);
    rt.platform.setAccess('dev-user-accountant', '9001', { member: true, role: 'viewer', seat: true });
    expect((await accountant.get('/api/v1/audit-logs')).status).toBe(403);
    expect((await accountant.get('/api/v1/me')).body.data.role).toBe('viewer');
  });
});

describe('organisation membership and seat checks on every request', () => {
  it('a seat removed on the platform blocks access with NO_ACCESS and the suite No-access URL', async () => {
    const staff = new TestClient(rt.app);
    await staff.loginAs('staff', '9001');
    rt.platform.setAccess('dev-user-staff', '9001', { member: true, role: 'member', seat: false });
    const res = await staff.get('/api/v1/me');
    expect(res.status).toBe(403);
    expect(res.body.error).toMatchObject({ code: 'NO_ACCESS', details: { reason: 'no_seat', noAccessUrl: rt.config.suite.noAccessUrl } });
    expect(await events('access.seat_revoked')).toHaveLength(1);
    rt.platform.reset();
    expect((await staff.get('/api/v1/me')).status).toBe(200);
  });

  it('a user removed from the organisation is refused', async () => {
    const staff = new TestClient(rt.app);
    await staff.loginAs('staff', '9001');
    rt.platform.setAccess('dev-user-staff', '9001', { member: false, role: 'none', seat: false });
    expect((await staff.get('/api/v1/me')).body.error.code).toBe('NO_ACCESS');
  });

  it('if the platform is unreachable, a recent positive check is honoured, an old one is refused (fail closed)', async () => {
    const admin = new TestClient(rt.app);
    await admin.loginAs('admin', '9001');
    rt.platform.setUnavailable(true);
    expect((await admin.get('/api/v1/me')).status).toBe(200);
    await rt.sql.query("UPDATE memberships SET checked_at = now() - interval '20 minutes'");
    const res = await admin.get('/api/v1/me');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });
});
