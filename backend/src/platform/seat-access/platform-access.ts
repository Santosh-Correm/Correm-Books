import { z } from 'zod';
import type { Logger } from '../../common/logging/logger.js';
import { signRequest } from '../signed-requests/signing.js';

/** What the central platform says about one user in one organisation for this app. */
export interface PlatformAccess {
  member: boolean;
  role: string;
  /** User has a seat for CORREM BOOKS and the organisation's subscription is active. */
  seat: boolean;
}

/** The central platform is the source of truth for membership, seats and roles. */
export interface PlatformAccessProvider {
  getAccess(platformUserId: string, platformOrgId: string): Promise<PlatformAccess>;
}

const AccessResponse = z.object({ member: z.boolean(), role: z.string().min(1).max(64), seat: z.boolean() });

/**
 * Asks the platform over a signed HTTP call.
 *
 * ASSUMED CONTRACT (BLOCKER B-02, to be confirmed with the platform owner):
 *   GET {SUITE_PLATFORM_URL}/api/apps/{APP_ID}/access?user={platformUserId}&org={platformOrgId}
 *   -> 200 { "member": bool, "role": string, "seat": bool }
 */
export class HttpPlatformAccessProvider implements PlatformAccessProvider {
  constructor(
    private readonly opts: { platformUrl: string; appId: string; secret: string; timeoutMs?: number },
    private readonly logger: Logger,
  ) {}

  async getAccess(platformUserId: string, platformOrgId: string): Promise<PlatformAccess> {
    const pathWithQuery = `/api/apps/${encodeURIComponent(this.opts.appId)}/access?user=${encodeURIComponent(platformUserId)}&org=${encodeURIComponent(platformOrgId)}`;
    const headers = signRequest(this.opts.secret, { appId: this.opts.appId, method: 'GET', pathWithQuery, body: '' });
    const res = await fetch(`${this.opts.platformUrl}${pathWithQuery}`, {
      method: 'GET',
      headers: { ...headers, accept: 'application/json' },
      signal: AbortSignal.timeout(this.opts.timeoutMs ?? 3000),
    });
    if (!res.ok) {
      this.logger.warn({ status: res.status }, 'platform access check failed');
      throw new Error(`Platform access check returned HTTP ${String(res.status)}`);
    }
    return AccessResponse.parse(await res.json());
  }
}
