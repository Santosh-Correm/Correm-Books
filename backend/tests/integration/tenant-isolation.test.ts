import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestClient, resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
let alpha: TestClient;
let beta: TestClient;
let alphaId: number;
let betaId: number;

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
  alpha = new TestClient(rt.app);
  beta = new TestClient(rt.app);
  await alpha.loginAs('admin', '9001');
  // Beta signs in three times, so its audit history has more entries than Alpha's.
  for (let i = 0; i < 3; i++) await beta.loginAs('beta-admin', '9002');
  const { rows } = await rt.sql.query<{ id: string; platform_org_id: string }>('SELECT id, platform_org_id FROM organisations');
  alphaId = Number(rows.find((r) => r.platform_org_id === '9001')?.id);
  betaId = Number(rows.find((r) => r.platform_org_id === '9002')?.id);
});

afterAll(async () => {
  await rt.close();
});

async function withTenantClient<T>(organisationId: number, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: rt.tenants.urlFor(organisationId) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

describe('organisation isolation', () => {
  it('gives each organisation its own database, pinned to it by org_identity', async () => {
    for (const [id, platformId] of [
      [alphaId, '9001'],
      [betaId, '9002'],
    ] as const) {
      const { rows } = await withTenantClient(id, (c) => c.query('SELECT organisation_id, platform_org_id FROM org_identity'));
      expect(rows).toEqual([{ organisation_id: id, platform_org_id: platformId }]);
    }
  });

  it("a user of organisation A asking for an id from organisation B gets 404, never B's data", async () => {
    const betaList = await beta.get('/api/v1/audit-logs');
    const betaIds = (betaList.body.data as { id: number }[]).map((e) => e.id);
    const alphaIds = ((await alpha.get('/api/v1/audit-logs')).body.data as { id: number }[]).map((e) => e.id);
    const onlyInBeta = betaIds.filter((id) => !alphaIds.includes(id));
    expect(onlyInBeta.length).toBeGreaterThan(0);
    for (const id of onlyInBeta) {
      const res = await alpha.get(`/api/v1/audit-logs/${String(id)}`);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('RESOURCE_NOT_FOUND');
    }
  });

  it("lists contain only the caller's organisation", async () => {
    const alphaActors = ((await alpha.get('/api/v1/audit-logs')).body.data as { actorUserId: string }[]).map((e) => e.actorUserId);
    expect(alphaActors).not.toContain('dev-user-beta-admin');
    const betaActors = ((await beta.get('/api/v1/audit-logs')).body.data as { actorUserId: string }[]).map((e) => e.actorUserId);
    expect(new Set(betaActors)).toEqual(new Set(['dev-user-beta-admin']));
  });

  it("the database itself refuses a row that names another organisation", async () => {
    await expect(
      withTenantClient(alphaId, (c) =>
        c.query("INSERT INTO audit_log (id, organisation_id, actor_type, action, entity_type) VALUES (gen_random_uuid(), $1, 'system', 'x', 'y')", [betaId]),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('org_identity cannot be altered, removed or emptied', async () => {
    await withTenantClient(alphaId, async (c) => {
      await expect(c.query('UPDATE org_identity SET organisation_id = organisation_id + 1')).rejects.toMatchObject({ code: 'CB001' });
      await expect(c.query('DELETE FROM org_identity')).rejects.toMatchObject({ code: 'CB001' });
      await expect(c.query('TRUNCATE org_identity CASCADE')).rejects.toMatchObject({ code: 'CB001' });
      await expect(c.query("INSERT INTO org_identity (organisation_id, platform_org_id) VALUES (999, 'x')")).rejects.toMatchObject({
        code: '23505',
      });
    });
  });

  it('a session belongs to the organisation it was opened for', async () => {
    const admin = new TestClient(rt.app);
    await admin.loginAs('admin', '9002');
    expect((await admin.get('/api/v1/me')).body.data.organisation.id).toBe('9002');
    const actors = ((await admin.get('/api/v1/audit-logs')).body.data as { actorUserId: string }[]).map((e) => e.actorUserId);
    expect(actors).toContain('dev-user-beta-admin');
    expect((await alpha.get('/api/v1/me')).body.data.organisation.id).toBe('9001');
  });
});
