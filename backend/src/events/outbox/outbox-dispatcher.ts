import { randomUUID } from 'node:crypto';
import type { Logger } from '../../common/logging/logger.js';
import type { TenantClient } from '../../database/prisma-client.js';
import type { EventBus } from '../event-bus.js';
import { OutboxRepository, toDomainEvent } from './outbox.repository.js';

export interface DispatchSettings {
  batchSize: number;
  maxAttempts: number;
  leaseSeconds: number;
  /** Safety bound for one run; the remainder is picked up by the next run. */
  maxBatches?: number;
}

export interface DispatchResult {
  processed: number;
  failed: number;
  dead: number;
}

/**
 * Delivers an organisation's outbox events to the event bus. Called by the job
 * worker ("outbox.dispatch" jobs); safe to run concurrently in several workers.
 */
export class OutboxDispatcher {
  private readonly repo = new OutboxRepository();
  readonly workerId = `${process.pid.toString()}-${randomUUID().slice(0, 8)}`;

  constructor(
    private readonly bus: EventBus,
    private readonly settings: DispatchSettings,
    private readonly logger: Logger,
  ) {}

  async dispatch(db: TenantClient, organisationId: number): Promise<DispatchResult> {
    const result: DispatchResult = { processed: 0, failed: 0, dead: 0 };
    const log = this.logger.child({ organisationId });
    for (let batch = 0; batch < (this.settings.maxBatches ?? 20); batch++) {
      const events = await this.repo.claim(db, this.workerId, this.settings.batchSize, this.settings.leaseSeconds);
      if (events.length === 0) break;
      for (const row of events) {
        try {
          await this.bus.deliver(db, toDomainEvent(row), log);
          await this.repo.markProcessed(db, row.id, this.workerId);
          result.processed += 1;
        } catch (err) {
          const outcome = await this.repo.markFailed(db, row, this.workerId, (err as Error).message, this.settings.maxAttempts);
          result[outcome] += 1;
          log[outcome === 'dead' ? 'error' : 'warn'](
            { eventId: row.id, eventType: row.eventType, attempts: row.attempts, err: { message: (err as Error).message } },
            outcome === 'dead' ? 'event dead-lettered' : 'event delivery failed; will retry',
          );
        }
      }
    }
    return result;
  }
}
