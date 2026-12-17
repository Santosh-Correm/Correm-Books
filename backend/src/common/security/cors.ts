import type { RequestHandler } from 'express';

const ALLOWED_HEADERS = 'Content-Type, X-App-Request, Idempotency-Key, X-Request-Id';

/**
 * CORS allowlist. With the default (empty) list no CORS headers are ever sent,
 * so browsers refuse to let other origins read API responses: the web app is
 * served from the same origin and does not need CORS. Origins listed in
 * CORS_ALLOWED_ORIGINS get credentialed access.
 */
export function corsAllowlist(allowedOrigins: string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.get('origin');
    if (allowed.size === 0 || origin === undefined || !allowed.has(origin)) {
      next();
      return;
    }
    res.vary('Origin');
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE');
      res.setHeader('Access-Control-Allow-Headers', ALLOWED_HEADERS);
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(204).end();
      return;
    }
    next();
  };
}
