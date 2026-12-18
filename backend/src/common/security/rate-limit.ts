import type { Request, RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { AppError } from '../errors/app-error.js';
import { sha256Hex } from './crypto.js';

export type RateLimitKey = 'ip' | 'session-or-ip';

const ipKey = (req: Request) => `ip:${ipKeyGenerator(req.ip ?? 'unknown')}`;

/** Keys by a hash of the session cookie so an office behind one NAT address is not throttled as one user. */
function sessionOrIpKey(cookieName: string) {
  return (req: Request) => {
    const header = req.headers.cookie ?? '';
    const match = header.split(';').find((c) => c.trim().startsWith(`${cookieName}=`));
    const token = match?.split('=')[1]?.trim();
    return token ? `s:${sha256Hex(token).slice(0, 32)}` : ipKey(req);
  };
}

/** A top-level page load in a browser (not a fetch from the app): it cannot show a JSON error. */
const isBrowserNavigation = (req: Request) =>
  req.method === 'GET' && (req.get('sec-fetch-mode') === 'navigate' || (req.get('accept') ?? '').includes('text/html'));

/**
 * In-memory fixed-window limiter. The gateway runs as a single container per the
 * suite packaging rules; a shared store (Redis) is needed only if that changes.
 */
export function createRateLimiter(opts: {
  perMinute: number;
  key: RateLimitKey;
  sessionCookieName: string;
  /** Where a limited browser page load is sent (the app's sign-in error page), instead of a raw JSON 429. */
  navigationRedirect?: string;
}): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit: opts.perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: opts.key === 'ip' ? ipKey : sessionOrIpKey(opts.sessionCookieName),
    handler: (req, res, next) => {
      if (opts.navigationRedirect && isBrowserNavigation(req)) {
        // The RateLimit headers (with the reset time) are already set; the page explains the wait.
        res.redirect(303, opts.navigationRedirect);
        return;
      }
      next(new AppError(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment and try again.'));
    },
  });
}
