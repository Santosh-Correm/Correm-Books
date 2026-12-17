import { describe, expect, it } from 'vitest';
import { signRequest, verifySignature } from '../../src/platform/signed-requests/signing.js';

const SECRET = 'x'.repeat(48);
const NOW = 1_800_000_000;

function sign(overrides: Partial<{ method: string; path: string; body: string; timestamp: number; appId: string }> = {}) {
  return signRequest(SECRET, {
    appId: overrides.appId ?? 'platform',
    method: overrides.method ?? 'GET',
    pathWithQuery: overrides.path ?? '/api/public/suite/orgs/9001/summary',
    body: overrides.body ?? '',
    timestamp: overrides.timestamp ?? NOW,
  });
}

const verify = (headers: Record<string, string>, req: { method?: string; path?: string; body?: string } = {}, secret = SECRET) =>
  verifySignature(
    secret,
    headers,
    { method: req.method ?? 'GET', pathWithQuery: req.path ?? '/api/public/suite/orgs/9001/summary', body: req.body ?? '' },
    { maxSkewSeconds: 300, nowSeconds: NOW },
  );

describe('signed requests', () => {
  it('accepts a correctly signed request', () => {
    expect(verify(sign())).toMatchObject({ ok: true, appId: 'platform' });
  });

  it('rejects a different secret', () => {
    expect(verify(sign(), {}, 'y'.repeat(48))).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('binds method, path and body', () => {
    expect(verify(sign(), { method: 'DELETE' })).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verify(sign(), { path: '/api/public/suite/orgs/9002/summary' })).toEqual({ ok: false, reason: 'bad_signature' });
    expect(verify(sign({ body: '{"a":1}' }), { body: '{"a":2}' })).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('binds the caller app id', () => {
    const headers = { ...sign(), 'x-suite-app': 'other-app' };
    expect(verify(headers)).toEqual({ ok: false, reason: 'bad_signature' });
  });

  it('rejects stale and future timestamps', () => {
    expect(verify(sign({ timestamp: NOW - 301 }))).toEqual({ ok: false, reason: 'stale_timestamp' });
    expect(verify(sign({ timestamp: NOW + 301 }))).toEqual({ ok: false, reason: 'stale_timestamp' });
  });

  it('rejects missing or malformed headers', () => {
    const { 'x-suite-nonce': _n, ...withoutNonce } = sign();
    expect(verify(withoutNonce)).toEqual({ ok: false, reason: 'missing_headers' });
    expect(verify({ ...sign(), 'x-suite-signature': 'sha1=abc' })).toEqual({ ok: false, reason: 'malformed_headers' });
    expect(verify({ ...sign(), 'x-suite-nonce': 'short' })).toEqual({ ok: false, reason: 'malformed_headers' });
  });
});
