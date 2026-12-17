import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SUITE_TEST_ENV, TestClient, mintAssertion, resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;

beforeAll(async () => {
  rt = await startTestRuntime({ AUTH_MODE: 'sso', ...SUITE_TEST_ENV });
});

beforeEach(async () => {
  await resetDatabases(rt);
});

afterAll(async () => {
  await rt.close();
});

const APP = 'http://localhost:5173';
const ERROR_PAGE = `${APP}/auth/error?reason=sso_failed`;

async function startFlow(client: TestClient, returnTo = '/sales/invoices') {
  const res = await client.get(`/api/auth/sso/start?returnTo=${encodeURIComponent(returnTo)}`);
  expect(res.status).toBe(302);
  const location = new URL(res.headers.location as string);
  return { location, state: location.searchParams.get('state') ?? '', nonce: location.searchParams.get('nonce') ?? '' };
}

const callback = (client: TestClient, token: string, state: string) =>
  client.get(`/api/auth/sso/callback?token=${encodeURIComponent(token)}&state=${encodeURIComponent(state)}`);

async function securityEventReasons(): Promise<string[]> {
  const { rows } = await rt.sql.query<{ reason: string }>(
    "SELECT details->>'reason' AS reason FROM security_events WHERE event_type = 'sso.callback_rejected' ORDER BY id",
  );
  return rows.map((r) => r.reason);
}

describe('SSO start', () => {
  it('redirects to the suite with app id, callback, state and nonce, and binds the state to this browser', async () => {
    const client = new TestClient(rt.app);
    const { location, state, nonce } = await startFlow(client);
    expect(`${location.origin}${location.pathname}`).toBe(SUITE_TEST_ENV.SUITE_SSO_AUTHORIZE_URL);
    expect(location.searchParams.get('app')).toBe('correm-books');
    expect(location.searchParams.get('redirect_uri')).toBe(`${APP}/api/auth/sso/callback`);
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(client.cookies.get('__Host-cb_sso')).toBe(state);
  });
});

describe('SSO callback', () => {
  it('creates a session from a valid assertion and returns the user to the page they asked for', async () => {
    const client = new TestClient(rt.app);
    const { state, nonce } = await startFlow(client, '/sales/invoices?status=open');
    const res = await callback(client, await mintAssertion({ nonce }), state);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`${APP}/sales/invoices?status=open`);
    expect(client.cookies.has('__Host-cb_session')).toBe(true);
    expect(client.cookies.has('__Host-cb_sso')).toBe(false);
    const me = await client.get('/api/v1/me');
    expect(me.status).toBe(200);
    expect(me.body.data).toMatchObject({ organisation: { id: '9001' }, role: 'admin', session: { authMethod: 'sso' } });
  });

  it('rejects a replayed assertion (same jti) and a replayed callback (state already used)', async () => {
    const first = new TestClient(rt.app);
    const f1 = await startFlow(first);
    const token = await mintAssertion({ nonce: f1.nonce }, { jti: 'fixed-jti-000001' });
    expect((await callback(first, token, f1.state)).headers.location).toBe(`${APP}/sales/invoices`);

    // Same callback URL again: the state has been consumed.
    first.cookies.set('__Host-cb_sso', f1.state);
    expect((await callback(first, token, f1.state)).headers.location).toBe(ERROR_PAGE);

    // A new flow presenting an assertion with an already-used jti.
    const second = new TestClient(rt.app);
    const f2 = await startFlow(second);
    const reused = await mintAssertion({ nonce: f2.nonce }, { jti: 'fixed-jti-000001' });
    expect((await callback(second, reused, f2.state)).headers.location).toBe(ERROR_PAGE);
    expect(second.cookies.has('__Host-cb_session')).toBe(false);
    expect(await securityEventReasons()).toEqual(['state_invalid_or_used', 'assertion_replayed']);
  });

  it('rejects a state that was not issued to this browser (login CSRF)', async () => {
    const victim = new TestClient(rt.app);
    const attacker = new TestClient(rt.app);
    const a = await startFlow(attacker);
    await startFlow(victim);
    const res = await callback(victim, await mintAssertion({ nonce: a.nonce }), a.state);
    expect(res.headers.location).toBe(ERROR_PAGE);
    expect(victim.cookies.has('__Host-cb_session')).toBe(false);
    expect(await securityEventReasons()).toEqual(['state_mismatch']);
  });

  const nowSeconds = Math.floor(Date.now() / 1000);
  it.each<[string, Parameters<typeof mintAssertion>[1], Record<string, string>]>([
    ['wrong audience', { audience: 'another-app' }, {}],
    ['wrong issuer', { issuer: 'https://evil.example' }, {}],
    ['wrong signing secret', { secret: 'not-the-app-secret-not-the-app-secret-0000' }, {}],
    ['expired', { issuedAt: nowSeconds - 900, expiresIn: nowSeconds - 600 }, {}],
    ['issued too long ago', { issuedAt: nowSeconds - 3600, expiresIn: nowSeconds + 600 }, {}],
    ['nonce mismatch', {}, { nonce: 'x'.repeat(43) }],
    ['invalid claims', {}, { email: 'not-an-email' }],
  ])('rejects an assertion with %s', async (_label, opts, claims) => {
    const client = new TestClient(rt.app);
    const { state, nonce } = await startFlow(client);
    const token = await mintAssertion({ nonce, ...claims }, opts);
    const res = await callback(client, token, state);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(ERROR_PAGE);
    expect(client.cookies.has('__Host-cb_session')).toBe(false);
  });

  it('sends users without a seat to the suite No-access page and creates no organisation database', async () => {
    const client = new TestClient(rt.app);
    const { state, nonce } = await startFlow(client);
    const res = await callback(client, await mintAssertion({ nonce, org_id: '9003', org_name: 'Gamma (test)', seat: false }), state);
    expect(res.headers.location).toBe(SUITE_TEST_ENV.SUITE_NO_ACCESS_URL);
    expect(client.cookies.has('__Host-cb_session')).toBe(false);
    const { rowCount } = await rt.sql.query("SELECT 1 FROM organisations WHERE platform_org_id = '9003'");
    expect(rowCount).toBe(0);
  });

  it('refuses company organisations (15 and 2) outside production', async () => {
    for (const orgId of ['15', '2']) {
      const client = new TestClient(rt.app);
      const { state, nonce } = await startFlow(client);
      const res = await callback(client, await mintAssertion({ nonce, org_id: orgId, org_name: 'Company' }), state);
      expect(res.headers.location).toBe(`${APP}/auth/error?reason=forbidden`);
    }
    const { rowCount } = await rt.sql.query("SELECT 1 FROM organisations WHERE platform_org_id IN ('15', '2')");
    expect(rowCount).toBe(0);
  });

  it('never redirects outside the app after sign-in', async () => {
    const client = new TestClient(rt.app);
    const { state, nonce } = await startFlow(client, 'https://evil.example/phish');
    expect((await callback(client, await mintAssertion({ nonce }), state)).headers.location).toBe(`${APP}/`);
  });

  it('does not offer development sign-in in SSO mode', async () => {
    const client = new TestClient(rt.app);
    expect((await client.post('/api/auth/dev/login', { user: 'admin', organisation: '9001' })).status).toBe(404);
    expect((await client.get('/api/auth/dev/fixtures')).status).toBe(404);
  });
});
