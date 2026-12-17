import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';
import { safeEqual } from '../../common/security/crypto.js';
import type { VerifiedIdentity } from '../auth/login.service.js';

/**
 * Verifies the signed sign-in assertion the suite sends to /api/auth/sso/callback.
 *
 * ASSUMED CONTRACT — pending the platform's specification (BLOCKER B-01):
 * a JWT signed with HS256 using the app secret (or an asymmetric key published
 * at SUITE_SSO_JWKS_URL) with claims:
 *   iss = SUITE_ISSUER, aud = APP_ID, sub = platform user id, exp, iat, jti, nonce,
 *   email, name, org_id, org_name, role, seat (boolean)
 */

const Claims = z.object({
  sub: z.string().min(1).max(128),
  jti: z.string().min(8).max(200),
  nonce: z.string().min(16).max(200),
  exp: z.number().int(),
  iat: z.number().int(),
  email: z.email().max(320),
  name: z.string().trim().min(1).max(200),
  org_id: z.union([z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), z.number().int().positive()]).transform(String),
  org_name: z.string().trim().min(1).max(300),
  role: z.string().trim().min(1).max(64),
  seat: z.boolean(),
});

export class SsoAssertionError extends Error {
  constructor(readonly reason: string) {
    super(`SSO assertion rejected: ${reason}`);
    this.name = 'SsoAssertionError';
  }
}

export interface AssertionVerifierOptions {
  issuer: string;
  audience: string;
  /** Shared app secret for HS256 assertions. */
  secret?: string | undefined;
  /** Platform JWKS for asymmetric assertions (takes precedence over the secret). */
  jwksUrl?: string | undefined;
  clockToleranceSeconds?: number;
  maxAgeSeconds?: number;
}

export interface VerifiedAssertion extends VerifiedIdentity {
  jti: string;
  expiresAt: Date;
}

export class SuiteAssertionVerifier {
  private readonly key: Uint8Array | JWTVerifyGetKey;
  private readonly algorithms: string[];

  constructor(private readonly opts: AssertionVerifierOptions) {
    if (opts.jwksUrl) {
      this.key = createRemoteJWKSet(new URL(opts.jwksUrl));
      this.algorithms = ['RS256', 'PS256', 'ES256', 'EdDSA'];
    } else if (opts.secret) {
      this.key = new TextEncoder().encode(opts.secret);
      this.algorithms = ['HS256'];
    } else {
      throw new Error('SSO verifier needs SUITE_APP_SECRET or SUITE_SSO_JWKS_URL');
    }
  }

  async verify(token: string, expectedNonce: string): Promise<VerifiedAssertion> {
    let payload: unknown;
    try {
      const verified = await jwtVerify(token, this.key as Uint8Array, {
        issuer: this.opts.issuer,
        audience: this.opts.audience,
        algorithms: this.algorithms,
        clockTolerance: this.opts.clockToleranceSeconds ?? 60,
        maxTokenAge: `${String(this.opts.maxAgeSeconds ?? 300)}s`,
        requiredClaims: ['exp', 'iat', 'jti', 'sub'],
      });
      payload = verified.payload;
    } catch (err) {
      throw new SsoAssertionError(`jwt_invalid:${(err as { code?: string }).code ?? 'unknown'}`);
    }
    const parsed = Claims.safeParse(payload);
    if (!parsed.success) throw new SsoAssertionError('claims_invalid');
    const c = parsed.data;
    if (!safeEqual(c.nonce, expectedNonce)) throw new SsoAssertionError('nonce_mismatch');
    return {
      platformUserId: c.sub,
      email: c.email,
      name: c.name,
      platformOrgId: c.org_id,
      orgName: c.org_name,
      role: c.role,
      seat: c.seat,
      jti: c.jti,
      expiresAt: new Date(c.exp * 1000),
    };
  }
}
