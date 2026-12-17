import { hmacSha256Hex, randomToken, safeEqual, sha256Hex } from '../../common/security/crypto.js';

/**
 * Signed calls between Correm Suite apps (suite rule: "only signed requests with
 * your app secret; never trust a request just because it comes from inside the
 * server").
 *
 * ASSUMED CONTRACT — pending confirmation of the platform's actual scheme
 * (docs/decisions/DECISION_LOG.md, BLOCKER B-02). The implementation is isolated
 * here so it can be aligned with the platform without touching callers.
 *
 *   X-Suite-App:       caller app id
 *   X-Suite-Timestamp: unix seconds
 *   X-Suite-Nonce:     16–128 chars [A-Za-z0-9_-], single use
 *   X-Suite-Signature: v1=<hex HMAC-SHA256(secret, canonical)>
 *
 *   canonical = "v1\n" + appId + "\n" + METHOD + "\n" + pathWithQuery + "\n"
 *             + timestamp + "\n" + nonce + "\n" + hex(SHA-256(raw body))
 */

export const SIGNATURE_HEADERS = {
  app: 'x-suite-app',
  timestamp: 'x-suite-timestamp',
  nonce: 'x-suite-nonce',
  signature: 'x-suite-signature',
} as const;

export const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const APP_ID_RE = /^[a-z0-9-]{2,40}$/;

export interface SignatureInput {
  appId: string;
  method: string;
  pathWithQuery: string;
  timestamp: number;
  nonce: string;
  body: Buffer | string | undefined;
}

export function canonicalString(input: SignatureInput): string {
  const bodyHash = sha256Hex(input.body ?? '');
  return ['v1', input.appId, input.method.toUpperCase(), input.pathWithQuery, String(input.timestamp), input.nonce, bodyHash].join('\n');
}

export function computeSignature(secret: string, input: SignatureInput): string {
  return `v1=${hmacSha256Hex(secret, canonicalString(input))}`;
}

/** Headers for an outgoing signed request. */
export function signRequest(
  secret: string,
  req: Omit<SignatureInput, 'timestamp' | 'nonce'> & { timestamp?: number; nonce?: string },
): Record<string, string> {
  const timestamp = req.timestamp ?? Math.floor(Date.now() / 1000);
  const nonce = req.nonce ?? randomToken(24);
  const signature = computeSignature(secret, { ...req, timestamp, nonce });
  return {
    [SIGNATURE_HEADERS.app]: req.appId,
    [SIGNATURE_HEADERS.timestamp]: String(timestamp),
    [SIGNATURE_HEADERS.nonce]: nonce,
    [SIGNATURE_HEADERS.signature]: signature,
  };
}

export type SignatureCheck =
  | { ok: true; appId: string; nonce: string; timestamp: number }
  | { ok: false; reason: 'missing_headers' | 'malformed_headers' | 'stale_timestamp' | 'bad_signature' };

/** Verifies headers, freshness and signature. Nonce single-use is enforced by the caller (it needs storage). */
export function verifySignature(
  secret: string,
  headers: Record<string, string | undefined>,
  req: { method: string; pathWithQuery: string; body: Buffer | string | undefined },
  opts: { maxSkewSeconds: number; nowSeconds?: number },
): SignatureCheck {
  const appId = headers[SIGNATURE_HEADERS.app];
  const ts = headers[SIGNATURE_HEADERS.timestamp];
  const nonce = headers[SIGNATURE_HEADERS.nonce];
  const signature = headers[SIGNATURE_HEADERS.signature];
  if (!appId || !ts || !nonce || !signature) return { ok: false, reason: 'missing_headers' };
  if (!APP_ID_RE.test(appId) || !/^\d{9,11}$/.test(ts) || !NONCE_RE.test(nonce) || !/^v1=[0-9a-f]{64}$/.test(signature)) {
    return { ok: false, reason: 'malformed_headers' };
  }
  const timestamp = Number(ts);
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > opts.maxSkewSeconds) return { ok: false, reason: 'stale_timestamp' };
  const expected = computeSignature(secret, { appId, method: req.method, pathWithQuery: req.pathWithQuery, timestamp, nonce, body: req.body });
  if (!safeEqual(expected, signature)) return { ok: false, reason: 'bad_signature' };
  return { ok: true, appId, nonce, timestamp };
}
