import type { RequestHandler } from 'express';
import { AppError } from '../../common/errors/app-error.js';
import type { ControlClient } from '../../database/prisma-client.js';
import type { SecurityEventService } from '../security-events/security-events.service.js';
import { SIGNATURE_HEADERS, verifySignature } from './signing.js';

export interface RequireSignatureOptions {
  secret: string | undefined;
  maxSkewSeconds: number;
  /** App ids allowed to call these routes (e.g. the platform). */
  allowedApps: string[];
}

const rejected = () => new AppError(401, 'SIGNATURE_INVALID', 'Request signature is missing or invalid.');

/**
 * Accepts only requests signed with the app secret by an allowed caller, within
 * the time window, with a nonce never seen before. The nonce is stored only
 * after the signature checks out, so unsigned traffic cannot fill the table.
 * Being inside the server's network proves nothing: every call is verified.
 */
export function requireSuiteSignature(db: ControlClient, events: SecurityEventService, opts: RequireSignatureOptions): RequestHandler {
  return async (req, _res, next) => {
    if (!opts.secret) {
      next(new AppError(503, 'SERVICE_UNAVAILABLE', 'Suite integration is not configured.'));
      return;
    }
    const headers = Object.fromEntries(Object.values(SIGNATURE_HEADERS).map((h) => [h, req.get(h)]));
    const check = verifySignature(
      opts.secret,
      headers,
      { method: req.method, pathWithQuery: req.originalUrl, body: req.rawBody },
      { maxSkewSeconds: opts.maxSkewSeconds },
    );
    const reject = (reason: string) => {
      events.recordAsync({ type: 'signature.rejected', severity: 'warning', req, details: { reason, path: req.path } });
      next(rejected());
    };
    if (!check.ok) {
      reject(check.reason);
      return;
    }
    if (!opts.allowedApps.includes(check.appId)) {
      reject('app_not_allowed');
      return;
    }
    // ON CONFLICT DO NOTHING: a nonce seen before inserts nothing, which means replay.
    const { count } = await db.signedRequestNonce.createMany({
      data: [{ nonce: check.nonce, appId: check.appId, expiresAt: new Date((check.timestamp + opts.maxSkewSeconds * 2) * 1000) }],
      skipDuplicates: true,
    });
    if (count === 0) {
      reject('replayed_nonce');
      return;
    }
    next();
  };
}
