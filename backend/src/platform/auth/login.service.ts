import { isUniqueViolation } from '../../common/errors/database-errors.js';
import type { Logger } from '../../common/logging/logger.js';
import type { ControlClient } from '../../database/prisma-client.js';
import type { TenantDatabaseManager } from '../../database/tenant-databases.js';
import type { Organisation, Session, User } from '../../generated/control/client.js';
import { auditService } from '../../modules/security/index.js';
import type { OrganisationRepository } from '../organisation/organisation.repository.js';
import type { TenantProvisioner } from '../organisation/tenant-provisioner.js';
import type { SecurityEventService } from '../security-events/security-events.service.js';
import type { SessionService } from '../session/session.service.js';

/** Identity and access facts that came from a trusted source (verified SSO assertion, or dev fixtures). */
export interface VerifiedIdentity {
  platformUserId: string;
  email: string;
  name: string;
  platformOrgId: string;
  orgName: string;
  role: string;
  seat: boolean;
}

export type LoginOutcome =
  | { kind: 'ok'; token: string; session: Session; user: User; organisation: Organisation }
  | { kind: 'no_access'; reason: 'no_seat' };

export interface LoginMeta {
  authMethod: 'sso' | 'dev';
  ip?: string | undefined;
  userAgent?: string | undefined;
  requestId: string;
}

/** Retries an upsert once if a concurrent sign-in inserted the same row first. */
async function upsertRace<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    return fn();
  }
}

/**
 * Turns a verified identity into a session. Shared by production SSO and the
 * development adapter so both exercise the same organisation, seat and session
 * logic; only the source of the identity differs.
 */
export class LoginService {
  constructor(
    private readonly db: ControlClient,
    private readonly organisations: OrganisationRepository,
    private readonly provisioner: TenantProvisioner,
    private readonly tenants: TenantDatabaseManager,
    private readonly sessions: SessionService,
    private readonly events: SecurityEventService,
    private readonly logger: Logger,
  ) {}

  private upsertUser(identity: VerifiedIdentity): Promise<User> {
    const now = new Date();
    const fields = { email: identity.email, displayName: identity.name, lastLoginAt: now };
    return upsertRace(() =>
      this.db.user.upsert({
        where: { platformUserId: identity.platformUserId },
        create: { platformUserId: identity.platformUserId, ...fields },
        update: fields,
      }),
    );
  }

  private async upsertMembership(userId: number, organisationId: number, role: string, seat: boolean): Promise<void> {
    const fields = { suiteRole: role, seatStatus: seat ? ('active' as const) : ('none' as const), checkedAt: new Date() };
    await upsertRace(() =>
      this.db.membership.upsert({
        where: { userId_organisationId: { userId, organisationId } },
        create: { userId, organisationId, ...fields },
        update: fields,
      }),
    );
  }

  async complete(identity: VerifiedIdentity, meta: LoginMeta): Promise<LoginOutcome> {
    const user = await this.upsertUser(identity);

    if (!identity.seat) {
      // Never create an organisation database for an organisation without access.
      const existing = await this.organisations.findActiveByPlatformId(identity.platformOrgId);
      if (existing) await this.upsertMembership(user.id, existing.id, identity.role, false);
      await this.events.record({
        type: 'login.no_access',
        severity: 'warning',
        organisationId: existing?.id ?? null,
        userId: user.id,
        details: { reason: 'no_seat', authMethod: meta.authMethod, platformOrgId: identity.platformOrgId },
      });
      return { kind: 'no_access', reason: 'no_seat' };
    }

    const organisation = await this.provisioner.ensure(identity.platformOrgId, identity.orgName);
    await this.upsertMembership(user.id, organisation.id, identity.role, true);
    const { token, session } = await this.sessions.create({
      userId: user.id,
      organisationId: organisation.id,
      authMethod: meta.authMethod,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    const tenantDb = await this.tenants.get(organisation.id);
    await auditService.record(
      tenantDb,
      organisation.id,
      { type: 'user', userId: user.platformUserId, name: user.displayName, requestId: meta.requestId, ip: meta.ip ?? null },
      { action: 'session.created', entityType: 'session', entityId: session.id, metadata: { authMethod: meta.authMethod } },
    );
    await this.events.record({
      type: 'login.succeeded',
      organisationId: organisation.id,
      userId: user.id,
      details: { authMethod: meta.authMethod, sessionId: session.id },
    });
    this.logger.info({ organisationId: organisation.id, userId: user.id, authMethod: meta.authMethod }, 'signed in');
    return { kind: 'ok', token, session, user, organisation };
  }
}
