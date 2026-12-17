import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { maskToken, sanitizeUrlForLog } from '../../src/common/logging/logger.js';
import { buildAppContentSecurityPolicy } from '../../src/common/security/headers.js';
import { readCookie, serializeHostCookie } from '../../src/platform/session/cookies.js';
import { safeReturnTo } from '../../src/platform/sso/return-to.js';

describe('post-login redirect target', () => {
  it.each([
    ['/sales/invoices?status=open', '/sales/invoices?status=open'],
    ['/', '/'],
    [undefined, '/'],
    ['https://evil.example', '/'],
    ['//evil.example/path', '/'],
    ['/\\evil.example', '/'],
    ['/path\r\nSet-Cookie: x=1', '/'],
    ['/api/v1/me', '/'],
    ['/' + 'a'.repeat(600), '/'],
  ])('%s -> %s', (input, expected) => {
    expect(safeReturnTo(input)).toBe(expected);
  });
});

describe('cookies', () => {
  it('issues __Host- cookies with all required attributes', () => {
    const c = serializeHostCookie('__Host-cb_session', 'abc_DEF-123', { maxAgeSeconds: 3600, sameSite: 'Lax' });
    expect(c).toBe('__Host-cb_session=abc_DEF-123; Path=/; Max-Age=3600; HttpOnly; Secure; SameSite=Lax');
  });

  it('refuses other cookie names and unexpected values', () => {
    expect(() => serializeHostCookie('session', 'x', { maxAgeSeconds: 1, sameSite: 'Lax' })).toThrow();
    expect(() => serializeHostCookie('__Host-x', 'a;b', { maxAgeSeconds: 1, sameSite: 'Lax' })).toThrow();
  });

  it('reads a cookie and ignores malformed values', () => {
    const req = (cookie: string) => ({ headers: { cookie } }) as unknown as Request;
    expect(readCookie(req('a=1; __Host-cb_session=tok_en-1; b=2'), '__Host-cb_session')).toBe('tok_en-1');
    expect(readCookie(req('__Host-cb_session=bad value'), '__Host-cb_session')).toBeUndefined();
    expect(readCookie(req(''), '__Host-cb_session')).toBeUndefined();
  });
});

describe('log hygiene', () => {
  it('masks credential query parameters', () => {
    const out = sanitizeUrlForLog('/api/auth/sso/callback?token=eyJhbGci.secret&state=abc&page=2');
    expect(out).not.toContain('eyJhbGci');
    expect(out).not.toContain('state=abc');
    expect(out).toContain('page=2');
  });

  it('masks tokens', () => {
    expect(maskToken('abcdefghijklmnop')).toBe('abcd…(16)');
    expect(maskToken('short')).toBe('****');
  });
});

describe('page Content-Security-Policy', () => {
  it('allows the suite frame and Bubble, nothing else external', () => {
    const csp = buildAppContentSecurityPolicy({
      isProduction: true,
      suite: {
        frameOrigins: ['https://suite.corremadvisory.com'],
        bubbleOrigin: 'https://bubble.corremadvisory.com/loader',
      } as never,
    });
    expect(csp).toContain("frame-ancestors 'self' https://suite.corremadvisory.com");
    expect(csp).toContain("script-src 'self' https://bubble.corremadvisory.com");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
  });
});
