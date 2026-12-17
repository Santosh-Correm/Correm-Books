import { noAccess, serviceUnavailable } from '../../common/errors/app-error.js';
import type { Logger } from '../../common/logging/logger.js';
import type { ControlClient } from '../../database/prisma-client.js';
import type { Membership, Organisation, User } from '../../generated/control/client.js';
import type { SecurityEventService } from '../security-events/security-events.service.js';
import type { PlatformAccess, PlatformAccessProvider } from './platform-access.js';

export interface SeatAccessSettings {
  recheckSeconds: number;
  graceSeconds: number;
  noAccessUrl: string | undefined;
}

/**
 * Suite rule: on every request, check the user's organisation and that they have
 * a seat for this app. The platform's answer is cached on the membership row for
 * `recheckSeconds`; after that the platform is asked again. If the platform cannot
 * be reached, a recent positive answer (within `graceSeconds`) is honoured,
 * otherwise access is refused (fail closed).
 */
export class SeatAccessService {
  private readonly inFlight = new Map<string, Promise<Membership>>();

  constructor(
    private readonly db: ControlClient,
    private readonly provider: PlatformAccessProvider,
    private readonly events: SecurityEventService,
    private readonly settings: SeatAccessSettings,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async ensureSeat(user: User, organisation: Organisation, membership: Membership): Promise<Membership> {
    const ageMs = this.now().getTime() - membership.checkedAt.getTime();
    if (ageMs <= this.settings.recheckSeconds * 1000) {
      if (membership.seatStatus !== 'active') throw noAccess(this.settings.noAccessUrl, 'no_seat');
      return membership;
    }

    const key = `${String(user.id)}|${String(organisation.id)}`;
    let pending = this.inFlight.get(key);
    if (!pending) {
      pending = this.recheck(user, organisation, membership, ageMs).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, pending);
    }
    const refreshed = await pending;
    if (refreshed.seatStatus !== 'active') throw noAccess(this.settings.noAccessUrl, 'no_seat');
    return refreshed;
  }

  private async recheck(user: User, organisation: Organisation, membership: Membership, ageMs: number): Promise<Membership> {
    let access: PlatformAccess;
    try {
      access = await this.provider.getAccess(user.platformUserId, organisation.platformOrgId);
    } catch (err) {
      const withinGrace = ageMs <= this.settings.graceSeconds * 1000 && membership.seatStatus === 'active';
      this.logger.warn({ organisationId: organisation.id, withinGrace, err: { message: (err as Error).message } }, 'platform access check unavailable');
      if (withinGrace) return membership;
      throw serviceUnavailable('Could not confirm your access with Correm Suite. Please retry shortly.');
    }
    const seatStatus = access.member && access.seat ? 'active' : 'none';
    const updated = await this.db.membership.update({
      where: { id: membership.id },
      data: { suiteRole: access.member ? access.role : membership.suiteRole, seatStatus, checkedAt: this.now() },
    });
    if (seatStatus !== 'active' && membership.seatStatus === 'active') {
      await this.events.record({
        type: 'access.seat_revoked',
        severity: 'warning',
        organisationId: organisation.id,
        userId: user.id,
        details: { member: access.member, seat: access.seat },
      });
    }
    return updated;
  }
}
