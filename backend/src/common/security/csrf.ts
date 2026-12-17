import type { Request, RequestHandler } from 'express';
import { AppError } from '../errors/app-error.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface CsrfOptions {
  /** e.g. https://books.corremadvisory.com */
  appOrigin: string;
  /** Extra origins explicitly allowed by CORS_ALLOWED_ORIGINS (empty by default). */
  trustedOrigins?: string[];
  /** Path prefixes authenticated by other means (signed suite calls). */
  exemptPathPrefixes: string[];
  onReject?: (req: Request, reason: string) => void;
}

/**
 * Suite rule: every POST/PUT/PATCH/DELETE must come from this app's own pages
 * (same origin or the X-App-Request: 1 header). Others get 403.
 *
 *  1. A foreign Origin header is always rejected (even with X-App-Request).
 *  2. Sec-Fetch-Site other than same-origin/none is rejected: other suite apps
 *     are "same-site" but must use signed server-to-server calls instead.
 *  3. Otherwise the request needs a matching Origin or X-App-Request: 1. A custom
 *     header cannot be sent cross-origin without a CORS preflight, and this API
 *     grants no CORS permissions.
 */
export function csrfGuard(opts: CsrfOptions): RequestHandler {
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method) || opts.exemptPathPrefixes.some((p) => req.path.startsWith(p))) {
      next();
      return;
    }
    const origin = req.get('origin');
    const fetchSite = req.get('sec-fetch-site');
    const appHeader = req.get('x-app-request') === '1';
    if (origin !== undefined && opts.trustedOrigins?.includes(origin)) {
      next();
      return;
    }
    let reason: string | null = null;
    if (origin !== undefined && origin !== opts.appOrigin) reason = 'foreign_origin';
    else if (fetchSite !== undefined && fetchSite !== 'same-origin' && fetchSite !== 'none') reason = `sec_fetch_site_${fetchSite}`;
    else if (origin === undefined && !appHeader) reason = 'missing_origin_and_app_header';
    if (reason) {
      opts.onReject?.(req, reason);
      next(new AppError(403, 'CSRF_REJECTED', 'This request was blocked because it did not come from CORREM BOOKS.'));
      return;
    }
    next();
  };
}
