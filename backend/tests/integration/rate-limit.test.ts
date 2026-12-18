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

  it('sends a limited browser page load to the app’s sign-in error page, and still answers API calls with JSON', async () => {
    // The window from the test above is still full for this client address.
    const page = await request(rt.app).get('/api/auth/sso/start?returnTo=%2Fdashboard').set('Sec-Fetch-Mode', 'navigate').set('Accept', 'text/html');
    expect(page.status).toBe(303);
    expect(page.headers.location).toBe(`${rt.config.app.baseUrl}/auth/error?reason=rate_limited`);
    expect(page.headers.ratelimit).toBeDefined();
    const api = await request(rt.app).get('/api/auth/sso/start?returnTo=%2Fdashboard').set('Accept', 'application/json');
    expect(api.status).toBe(429);
    expect(api.body.error).toMatchObject({ code: 'RATE_LIMITED' });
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
