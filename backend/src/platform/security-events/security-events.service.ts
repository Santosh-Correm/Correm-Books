import type { Request } from 'express';
import type { Logger } from '../../common/logging/logger.js';
import type { ControlClient } from '../../database/prisma-client.js';
import { toJsonObject } from '../../common/utils/json.js';

export type SecurityEventType =
  | 'login.succeeded'
  | 'login.no_access'
  | 'sso.callback_rejected'
  | 'session.revoked'
  | 'logout'
  | 'csrf.rejected'
  | 'access.denied'
  | 'access.seat_revoked'
  | 'signature.rejected'
  | 'organisation.provisioned'
  | 'organisation.deleted'
  | 'organisation.exported';

export interface SecurityEventInput {
  type: SecurityEventType;
  severity?: 'info' | 'warning' | 'critical';
  organisationId?: number | null;
  userId?: number | null;
  details?: Record<string, unknown>;
  req?: Request;
}

/**
 * Security event history (login activity, denied access, rejected requests) in
 * the control database. Recording never throws: a logging failure must not
 * turn into a user-facing error, but it is reported in the application log.
 */
export class SecurityEventService {
  /** Writes started by recordAsync and not yet finished; flush() waits for them. */
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly db: ControlClient,
    private readonly logger: Logger,
  ) {}

  async record(event: SecurityEventInput): Promise<void> {
    const severity = event.severity ?? 'info';
    try {
      await this.db.securityEvent.create({
        data: {
          eventType: event.type,
          severity,
          organisationId: event.organisationId ?? null,
          userId: event.userId ?? null,
          ip: event.req?.ip ?? null,
          requestId: event.req?.requestId ?? null,
          ...(event.details ? { details: toJsonObject(event.details) } : {}),
        },
      });
    } catch (err) {
      this.logger.error({ err: { message: (err as Error).message }, eventType: event.type }, 'failed to record security event');
    }
    if (severity !== 'info') {
      this.logger.warn({ eventType: event.type, organisationId: event.organisationId, details: event.details }, 'security event');
    }
  }

  /** Fire-and-forget variant for middleware that must not wait on the database. */
  recordAsync(event: SecurityEventInput): void {
    const write = this.record(event).finally(() => this.pending.delete(write));
    this.pending.add(write);
  }

  /** Waits for outstanding fire-and-forget writes (graceful shutdown, tests). */
  async flush(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }
}
