import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestClient, resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;

beforeAll(async () => {
  rt = await startTestRuntime({ RATE_LIMIT_AUTH_PER_MINUTE: '3', RATE_LIMIT_API_PER_MINUTE: '5' });
  await resetDatabases(rt);
});

afterAll(async () => {
  await rt.close();
});

describe('rate limiting', () => {
  it('limits sign-in endpoints per client address and answers with the standard error envelope', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await request(rt.app).get('/api/auth/dev/fixtures')).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
    const res = await request(rt.app).get('/api/auth/dev/fixtures');
    expect(res.body.error).toMatchObject({ code: 'RATE_LIMITED', requestId: expect.any(String) });
    expect(res.headers.ratelimit).toBeDefined();
  });

  it('limits the API per session, so one user cannot use up another user’s allowance', async () => {
    // A separate runtime keeps the auth limit above out of the way of signing in.
    const api = await startTestRuntime({ RATE_LIMIT_API_PER_MINUTE: '5' });
    try {
      await resetDatabases(api);
      const first = new TestClient(api.app);
      const second = new TestClient(api.app);
      await first.loginAs('admin', '9001');
      await second.loginAs('accountant', '9001');
      const firstStatuses: number[] = [];
      for (let i = 0; i < 6; i++) firstStatuses.push((await first.get('/api/v1/me')).status);
      expect(firstStatuses).toEqual([200, 200, 200, 200, 200, 429]);
      expect((await second.get('/api/v1/me')).status).toBe(200);
    } finally {
      await api.close();
    }
  });
});
