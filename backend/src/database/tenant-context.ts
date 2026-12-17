import type { Membership, Organisation, User } from '../generated/control/client.js';
import type { AppRole } from '../platform/permissions/permissions.js';
import type { TenantClient } from './prisma-client.js';

/**
 * Everything a business endpoint may use about the caller. It is built by the
 * access middleware from the server-side session (never from anything the
 * browser sends), and it is the only way to reach organisation data: the
 * `db` client is connected to this organisation's own database.
 */
export interface TenantContext {
  organisation: Organisation;
  user: User;
  membership: Membership;
  role: AppRole;
  db: TenantClient;
}

/** Who did something, as recorded in audit history and events. */
export interface Actor {
  type: 'user' | 'system' | 'platform';
  userId: string | null;
  name: string | null;
  requestId: string | null;
  ip: string | null;
}

export const SYSTEM_ACTOR: Actor = { type: 'system', userId: null, name: 'CORREM BOOKS', requestId: null, ip: null };
