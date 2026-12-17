import type { Logger } from '../common/logging/logger.js';
import type { TenantClient, TenantTx } from '../database/prisma-client.js';
import { inTransaction } from '../database/transaction-manager.js';
import { contractFor, type DomainEvent } from './event-types.js';

export interface EventHandlerContext {
  /** Transaction in which the handler's own writes and its "processed" mark commit together. */
  tx: TenantTx;
  logger: Logger;
}

export type EventHandler = (event: DomainEvent, ctx: EventHandlerContext) => Promise<void>;

interface Subscription {
  name: string;
  handler: EventHandler;
}

/**
 * In-process event bus for asynchronous module communication. Delivery is
 * at least once (from the outbox); each handler runs at most once per event
 * thanks to the processed_events inbox, which is written in the same
 * transaction as the handler's own changes. A handler that throws rolls back
 * completely and the event is retried later; handlers that already succeeded
 * are not run again.
 */
export class EventBus {
  private readonly subscriptions = new Map<string, Subscription[]>();

  /** `name` must be stable: it is the key that remembers which events a handler processed. */
  subscribe(eventType: string, name: string, handler: EventHandler): void {
    const list = this.subscriptions.get(eventType) ?? [];
    if (list.some((s) => s.name === name)) throw new Error(`Handler ${name} is already subscribed to ${eventType}`);
    list.push({ name, handler });
    this.subscriptions.set(eventType, list);
  }

  handlersFor(eventType: string): string[] {
    return (this.subscriptions.get(eventType) ?? []).map((s) => s.name);
  }

  async deliver(db: TenantClient, event: DomainEvent, logger: Logger): Promise<{ ran: string[]; skipped: string[] }> {
    const contract = contractFor(event.eventType, event.eventVersion);
    if (!contract) throw new Error(`No contract for ${event.eventType}@${String(event.eventVersion)}`);
    const checked: DomainEvent = { ...event, payload: contract.payload.parse(event.payload) };
    const ran: string[] = [];
    const skipped: string[] = [];
    for (const { name, handler } of this.subscriptions.get(event.eventType) ?? []) {
      const didRun = await inTransaction(db, async (tx) => {
        const mark = await tx.processedEvent.createMany({
          data: [{ handler: name, eventId: event.eventId, organisationId: event.organisationId }],
          skipDuplicates: true,
        });
        if (mark.count === 0) return false;
        await handler(checked, { tx, logger: logger.child({ handler: name, eventId: event.eventId }) });
        return true;
      });
      (didRun ? ran : skipped).push(name);
    }
    return { ran, skipped };
  }
}
