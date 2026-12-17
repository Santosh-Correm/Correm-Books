import type { ControlClient } from '../database/prisma-client.js';
import type { SessionService } from './session/session.service.js';

/**
 * Removes expired security state from the control database. Scheduled by the
 * job worker (jobs/schedulers) every 10 minutes.
 */
export async function purgeExpiredSecurityState(db: ControlClient, sessions: SessionService): Promise<Record<string, number>> {
  const now = new Date();
  const hourAgo = new Date(now.getTime() - 3_600_000);
  const [states, assertions, nonces] = await Promise.all([
    db.ssoState.deleteMany({ where: { expiresAt: { lt: hourAgo } } }),
    db.usedAssertion.deleteMany({ where: { expiresAt: { lt: hourAgo } } }),
    db.signedRequestNonce.deleteMany({ where: { expiresAt: { lt: now } } }),
  ]);
  const endedSessions = await sessions.purgeEnded(30);
  return { ssoStates: states.count, usedAssertions: assertions.count, signedRequestNonces: nonces.count, endedSessions };
}
