import type { ControlClient } from '../../database/prisma-client.js';
import type { Membership, Organisation, Session, User } from '../../generated/control/client.js';

export type SessionWithContext = Session & { user: User; organisation: Organisation };

/** Database access for server-side sessions (control database). */
export class SessionRepository {
  constructor(private readonly db: ControlClient) {}

  insert(data: {
    tokenHash: string;
    userId: number;
    organisationId: number;
    authMethod: 'sso' | 'dev';
    createdAt: Date;
    idleExpiresAt: Date;
    absoluteExpiresAt: Date;
    ip: string | null;
    userAgent: string | null;
  }): Promise<Session> {
    return this.db.session.create({ data: { ...data, lastSeenAt: data.createdAt } });
  }

  /** One indexed lookup returning the session with its user and organisation. */
  findByTokenHash(tokenHash: string): Promise<SessionWithContext | null> {
    return this.db.session.findUnique({ where: { tokenHash }, include: { user: true, organisation: true } });
  }

  findMembership(userId: number, organisationId: number): Promise<Membership | null> {
    return this.db.membership.findUnique({ where: { userId_organisationId: { userId, organisationId } } });
  }

  async touch(id: string, lastSeenAt: Date, idleExpiresAt: Date): Promise<void> {
    await this.db.session.update({ where: { id }, data: { lastSeenAt, idleExpiresAt } });
  }

  async revoke(id: string, at: Date, reason: string): Promise<boolean> {
    const { count } = await this.db.session.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: at, revokeReason: reason } });
    return count > 0;
  }

  async revokeAllForOrganisation(organisationId: number, at: Date, reason: string): Promise<number> {
    const { count } = await this.db.session.updateMany({ where: { organisationId, revokedAt: null }, data: { revokedAt: at, revokeReason: reason } });
    return count;
  }

  listActive(userId: number, organisationId: number, now: Date): Promise<Session[]> {
    return this.db.session.findMany({
      where: { userId, organisationId, revokedAt: null, idleExpiresAt: { gt: now }, absoluteExpiresAt: { gt: now } },
      orderBy: { lastSeenAt: 'desc' },
    });
  }

  findOwned(id: string, userId: number, organisationId: number): Promise<Session | null> {
    return this.db.session.findFirst({ where: { id, userId, organisationId } });
  }

  async deleteEndedBefore(cutoff: Date): Promise<number> {
    const { count } = await this.db.session.deleteMany({
      where: { OR: [{ absoluteExpiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] },
    });
    return count;
  }
}
