import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config/env.js';

const KEY = `k1:${randomBytes(32).toString('base64')}`;
const SECRET = 's'.repeat(40);

const base = {
  DATABASE_URL: 'postgres://u:p@localhost:5432/correm_books_control',
  DATA_ENCRYPTION_KEY: KEY,
  REDIS_URL: 'redis://:pw@localhost:6379/0',
};

const ssoEnv = {
  AUTH_MODE: 'sso',
  SUITE_ISSUER: 'https://suite.corremadvisory.com',
  SUITE_SSO_AUTHORIZE_URL: 'https://suite.corremadvisory.com/sso/authorize',
  SUITE_PLATFORM_URL: 'https://suite.corremadvisory.com',
  SUITE_NO_ACCESS_URL: 'https://suite.corremadvisory.com/no-access',
  SUITE_LOGOUT_URL: 'https://suite.corremadvisory.com/logout',
  SUITE_APP_SECRET: SECRET,
};

const prod = { ...base, ...ssoEnv, NODE_ENV: 'production', APP_BASE_URL: 'https://books.corremadvisory.com', TRUST_PROXY: '1', HOST: '0.0.0.0' };

function problems(env: Record<string, string>): string[] {
  try {
    loadConfig(env);
    return [];
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
}

describe('configuration safety', () => {
  it('accepts a complete production configuration', () => {
    const cfg = loadConfig(prod);
    expect(cfg.isProduction).toBe(true);
    expect(cfg.auth.mode).toBe('sso');
    expect(cfg.app.origin).toBe('https://books.corremadvisory.com');
  });

  it('refuses development sign-in in production', () => {
    expect(problems({ ...prod, AUTH_MODE: 'dev' })).toContain('AUTH_MODE=dev is forbidden when NODE_ENV=production');
  });

  it('refuses development sign-in on a non-local address even outside production', () => {
    const p = problems({ ...base, NODE_ENV: 'development', AUTH_MODE: 'dev', APP_BASE_URL: 'https://books-staging.corremadvisory.com' });
    expect(p.some((x) => x.includes('APP_BASE_URL on localhost'))).toBe(true);
    const p2 = problems({ ...base, NODE_ENV: 'development', AUTH_MODE: 'dev', APP_BASE_URL: 'http://localhost:5173', HOST: '0.0.0.0' });
    expect(p2.some((x) => x.includes('HOST to be a loopback'))).toBe(true);
  });

  it('defaults to SSO and then requires every suite setting', () => {
    const p = problems({ ...base, NODE_ENV: 'development', APP_BASE_URL: 'http://localhost:5173' });
    expect(p).toEqual(expect.arrayContaining(['SUITE_ISSUER is required when AUTH_MODE=sso', 'SUITE_APP_SECRET is required when AUTH_MODE=sso']));
  });

  it('requires https, a proxy setting and real secrets in production', () => {
    expect(problems({ ...prod, APP_BASE_URL: 'http://books.corremadvisory.com' })).toContain('APP_BASE_URL must use https in production');
    expect(problems({ ...prod, TRUST_PROXY: '0' }).some((x) => x.startsWith('TRUST_PROXY'))).toBe(true);
    expect(problems({ ...prod, SUITE_APP_SECRET: 'change-me-change-me-change-me-change-me' })).toContain(
      'SUITE_APP_SECRET still contains a placeholder value',
    );
  });

  it('rejects malformed values', () => {
    expect(problems({ ...prod, DATABASE_URL: 'mysql://x' }).some((x) => x.startsWith('DATABASE_URL'))).toBe(true);
    expect(problems({ ...prod, DATA_ENCRYPTION_KEY: 'nope' }).some((x) => x.startsWith('DATA_ENCRYPTION_KEY'))).toBe(true);
    expect(problems({ ...prod, SUITE_APP_SECRET: 'short' }).some((x) => x.startsWith('SUITE_APP_SECRET'))).toBe(true);
  });

  it('protects company organisations 15 and 2 by default', () => {
    expect(loadConfig(prod).protectedOrgIds).toEqual(['15', '2']);
  });
});
