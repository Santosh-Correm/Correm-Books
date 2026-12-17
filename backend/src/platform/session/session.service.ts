import { randomToken, sha256Hex } from '../../common/security/crypto.js';
import type { Membership, Organisation, Session, User } from '../../generated/control/client.js';
import type { SessionRepository } from './session.repository.js';

export interface AuthContext {
  session: Session;
  user: User;
  organisation: Organisation;
  /** Null when the platform no longer lists the user as a member. */
  membership: Membership | null;
}

export interface SessionSettings {
  idleMinutes: number;
  absoluteHours: number;
}

/** 32 random bytes, base64url. */
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
/** Avoids a write per request: last_seen/idle expiry move at most once a minute. */
const TOUCH_INTERVAL_MS = 60_000;

/**
 * Server-side sessions. The browser holds only a random token in an HttpOnly
 * __Host- cookie; the database stores its SHA-256 hash, so a database leak does
 * not reveal usable session tokens.
 */
export class SessionService {
  constructor(
    private readonly repo: SessionRepository,
    private readonly settings: SessionSettings,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get absoluteMaxAgeSeconds(): number {
    return this.settings.absoluteHours * 3600;
  }

  private idleExpiry(from: Date, absolute: Date): Date {
    const idle = new Date(from.getTime() + this.settings.idleMinutes * 60_000);
    return idle < absolute ? idle : absolute;
  }

  async create(input: {
    userId: number;
    organisationId: number;
    authMethod: 'sso' | 'dev';
    ip?: string | undefined;
    userAgent?: string | undefined;
  }): Promise<{ token: string; session: Session }> {
    const token = randomToken(32);
    const now = this.now();
    const absolute = new Date(now.getTime() + this.absoluteMaxAgeSeconds * 1000);
    const session = await this.repo.insert({
      tokenHash: sha256Hex(token),
      userId: input.userId,
      organisationId: input.organisationId,
      authMethod: input.authMethod,
      createdAt: now,
      idleExpiresAt: this.idleExpiry(now, absolute),
      absoluteExpiresAt: absolute,
      ip: input.ip ?? null,
      userAgent: input.userAgent?.slice(0, 512) ?? null,
    });
    return { token, session };
  }

  /** Returns the live session for a cookie token, or null if unknown, revoked or expired. */
  async resolve(token: string | undefined): Promise<AuthContext | null> {
    if (!token || !TOKEN_RE.test(token)) return null;
    const now = this.now();
    const found = await this.repo.findByTokenHash(sha256Hex(token));
    if (!found) return null;
    const { user, organisation, ...session } = found;
    if (session.revokedAt || session.idleExpiresAt <= now || session.absoluteExpiresAt <= now) return null;

    if (now.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
      const idleExpiresAt = this.idleExpiry(now, session.absoluteExpiresAt);
      await this.repo.touch(session.id, now, idleExpiresAt);
      session.lastSeenAt = now;
      session.idleExpiresAt = idleExpiresAt;
    }
    const membership = await this.repo.findMembership(user.id, organisation.id);
    return { session, user, organisation, membership };
  }

  revoke(sessionId: string, reason: string): Promise<boolean> {
    return this.repo.revoke(sessionId, this.now(), reason);
  }

  revokeAllForOrganisation(organisationId: number, reason: string): Promise<number> {
    return this.repo.revokeAllForOrganisation(organisationId, this.now(), reason);
  }

  /** The user's live sessions in one organisation (for "active sessions" / remote sign-out). */
  listActive(userId: number, organisationId: number): Promise<Session[]> {
    return this.repo.listActive(userId, organisationId, this.now());
  }

  findOwned(sessionId: string, userId: number, organisationId: number): Promise<Session | null> {
    return this.repo.findOwned(sessionId, userId, organisationId);
  }

  /** Deletes sessions that ended more than `retentionDays` ago (kept meanwhile as login history). */
  purgeEnded(retentionDays = 30): Promise<number> {
    return this.repo.deleteEndedBefore(new Date(this.now().getTime() - retentionDays * 86_400_000));
  }
}
