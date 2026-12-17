import type { Request, Response } from 'express';

/** Session cookie. "__Host-" makes the browser require Secure, Path=/ and no Domain attribute. */
export const SESSION_COOKIE = '__Host-cb_session';
/** Short-lived cookie binding an SSO round trip to the browser that started it. */
export const SSO_STATE_COOKIE = '__Host-cb_sso';

export interface CookieOptions {
  maxAgeSeconds: number;
  sameSite: 'Lax' | 'Strict';
}

const COOKIE_VALUE_RE = /^[A-Za-z0-9_-]{1,256}$/;

/**
 * Serialises a __Host- cookie. Values are generated tokens (base64url), so no
 * encoding is needed; anything else is refused.
 */
export function serializeHostCookie(name: string, value: string, opts: CookieOptions): string {
  if (!name.startsWith('__Host-')) throw new Error('Only __Host- cookies are issued by this app');
  if (value !== '' && !COOKIE_VALUE_RE.test(value)) throw new Error('Refusing to set an unexpected cookie value');
  return `${name}=${value}; Path=/; Max-Age=${String(Math.max(0, Math.floor(opts.maxAgeSeconds)))}; HttpOnly; Secure; SameSite=${opts.sameSite}`;
}

export function appendCookie(res: Response, cookie: string): void {
  const existing = res.getHeader('Set-Cookie');
  const list = existing === undefined ? [] : Array.isArray(existing) ? existing : [String(existing)];
  res.setHeader('Set-Cookie', [...list, cookie]);
}

export function setHostCookie(res: Response, name: string, value: string, opts: CookieOptions): void {
  appendCookie(res, serializeHostCookie(name, value, opts));
}

export function clearHostCookie(res: Response, name: string): void {
  appendCookie(res, serializeHostCookie(name, '', { maxAgeSeconds: 0, sameSite: 'Lax' }));
}

/** Reads one cookie from the Cookie header (first occurrence wins). */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      return COOKIE_VALUE_RE.test(value) ? value : undefined;
    }
  }
  return undefined;
}
