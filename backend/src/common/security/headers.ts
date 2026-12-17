import type { RequestHandler } from 'express';
import helmet from 'helmet';
import type { AppConfig } from '../../config/env.js';

/**
 * Headers for API responses (JSON): nothing may be framed, scripted or embedded.
 * The page CSP for the frontend (which must allow the suite frame and Bubble) is
 * produced by buildAppContentSecurityPolicy and applied by the frontend's Nginx.
 */
export function apiSecurityHeaders(config: Pick<AppConfig, 'isProduction'>): RequestHandler {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'none'"],
        'frame-ancestors': ["'none'"],
        'base-uri': ["'none'"],
        'form-action': ["'none'"],
      },
    },
    strictTransportSecurity: config.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    referrerPolicy: { policy: 'no-referrer' },
    xFrameOptions: { action: 'deny' },
  });
}

/**
 * Content-Security-Policy for the CORREM BOOKS web pages (suite rule: allow the
 * suite frame and Bubble). Kept here so the policy is versioned and tested with
 * the backend configuration it depends on.
 */
export function buildAppContentSecurityPolicy(config: Pick<AppConfig, 'isProduction' | 'suite'>): string {
  const bubble = config.suite.bubbleOrigin ? new URL(config.suite.bubbleOrigin).origin : null;
  const frameAncestors = config.suite.frameOrigins.map((o) => new URL(o).origin);
  const directives: [string, string[]][] = [
    ['default-src', ["'self'"]],
    ['script-src', ["'self'", ...(bubble ? [bubble] : [])]],
    ['style-src', ["'self'", "'unsafe-inline'"]],
    ['img-src', ["'self'", 'data:', 'blob:', ...(bubble ? [bubble] : [])]],
    ['font-src', ["'self'", 'data:']],
    ['connect-src', ["'self'", ...(bubble ? [bubble] : [])]],
    ['frame-src', bubble ? [bubble] : ["'none'"]],
    ['frame-ancestors', ["'self'", ...frameAncestors]],
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    ['form-action', ["'self'"]],
  ];
  const policy = directives.map(([k, v]) => `${k} ${v.join(' ')}`);
  if (config.isProduction) policy.push('upgrade-insecure-requests');
  return policy.join('; ');
}
