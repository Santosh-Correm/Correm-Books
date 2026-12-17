import type { TenantClient, TenantDb } from '../../database/prisma-client.js';
import type { OutboxEvent } from '../../generated/tenant/client.js';
import { contractFor, type DomainEvent, type EmitEventInput } from '../event-types.js';

export function toDomainEvent(row: OutboxEvent): DomainEvent {
  return {
    eventId: row.id,
    eventType: row.eventType,
    eventVersion: row.eventVersion,
    organisationId: row.organisationId,
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    occurredAt: row.occurredAt,
    correlationId: row.correlationId,
    causationId: row.causationId,
    idempotencyKey: row.idempotencyKey,
    payload: row.payload,
  };
}

/**
 * Writes a domain event to the outbox. Call it with the open transaction of
 * the business change: the event exists if and only if the change committed.
 */
export async function emitEvent<P>(tx: TenantDb, organisationId: number, input: EmitEventInput<P>): Promise<string> {
  const eventVersion = input.eventVersion ?? 1;
  const contract = contractFor(input.eventType, eventVersion);
  if (!contract) throw new Error(`Unknown event ${input.eventType}@${String(eventVersion)}: define it with defineEvent()`);
  const payload = contract.payload.parse(input.payload) as object;
  const row = await tx.outboxEvent.create({
    data: {
      organisationId,
      eventType: input.eventType,
      eventVersion,
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      idempotencyKey: input.idempotencyKey,
      correlationId: input.correlationId ?? null,
      causationId: input.causationId ?? null,
      payload,
    },
    select: { id: true },
  });
  return row.id;
}

/** Queue mechanics of the outbox: claim with a lease, complete, retry, dead-letter. */
export class OutboxRepository {
  /**
   * Claims up to `limit` deliverable events with FOR UPDATE SKIP LOCKED, so
   * concurrent workers never take the same event. An event left `processing`
   * by a crashed worker becomes claimable again once its lease expires.
   */
  async claim(db: TenantClient, workerId: string, limit: number, leaseSeconds: number): Promise<OutboxEvent[]> {
    const ids = await db.$queryRaw<{ id: string }[]>`
      UPDATE outbox_events o
         SET status = 'processing', locked_at = now(), locked_by = ${workerId}, attempts = o.attempts + 1
       WHERE o.id IN (
             SELECT id FROM outbox_events
              WHERE (status IN ('pending', 'failed') AND available_at <= now())
                 OR (status = 'processing' AND locked_at < now() - make_interval(secs => ${leaseSeconds}))
              ORDER BY available_at, id
              LIMIT ${limit}
              FOR UPDATE SKIP LOCKED)
      RETURNING o.id`;
    if (ids.length === 0) return [];
    return db.outboxEvent.findMany({ where: { id: { in: ids.map((r) => r.id) } }, orderBy: [{ availableAt: 'asc' }, { id: 'asc' }] });
  }

  async markProcessed(db: TenantClient, id: string, workerId: string): Promise<void> {
    await db.outboxEvent.updateMany({
      where: { id, lockedBy: workerId },
      data: { status: 'processed', processedAt: new Date(), lockedAt: null, lockedBy: null, lastError: null },
    });
  }

  /** Schedules a retry with exponential backoff, or dead-letters after `maxAttempts`. */
  async markFailed(db: TenantClient, event: OutboxEvent, workerId: string, error: string, maxAttempts: number): Promise<'failed' | 'dead'> {
    const dead = event.attempts >= maxAttempts;
    const delayMs = Math.min(2 ** event.attempts * 1000, 60 * 60_000);
    await db.outboxEvent.updateMany({
      where: { id: event.id, lockedBy: workerId },
      data: {
        status: dead ? 'dead' : 'failed',
        lastError: error.slice(0, 2000),
        availableAt: new Date(Date.now() + delayMs),
        lockedAt: null,
        lockedBy: null,
      },
    });
    return dead ? 'dead' : 'failed';
  }

  /** Operator control: put dead-lettered events back in the queue. */
  async requeueDead(db: TenantClient, ids?: string[]): Promise<number> {
    const { count } = await db.outboxEvent.updateMany({
      where: { status: 'dead', ...(ids ? { id: { in: ids } } : {}) },
      data: { status: 'pending', attempts: 0, availableAt: new Date(), lastError: null },
    });
    return count;
  }

  async hasDeliverable(db: TenantClient): Promise<boolean> {
    const n = await db.outboxEvent.count({ where: { status: { in: ['pending', 'failed'] }, availableAt: { lte: new Date() } }, take: 1 });
    return n > 0;
  }

  async stats(db: TenantClient): Promise<Record<string, number>> {
    const groups = await db.outboxEvent.groupBy({ by: ['status'], _count: { _all: true } });
    return Object.fromEntries(groups.map((g) => [g.status, g._count._all]));
  }
}
