import type { ZodType } from 'zod';

/**
 * Domain events: facts about completed business operations ("journal posted",
 * "invoice approved"). They are written to the transactional outbox in the same
 * database transaction as the change itself, and delivered afterwards, at least
 * once, to the handlers subscribed to them (see event-bus.ts).
 *
 * Events never replace an immediate consistency requirement: a posting that
 * must update the ledger does so synchronously through the owning service;
 * events drive secondary work (notifications, projections, emails, webhooks).
 */
export interface DomainEvent<P = unknown> {
  eventId: string;
  eventType: string;
  /** Version of the payload contract. */
  eventVersion: number;
  organisationId: number;
  aggregateType: string;
  aggregateId: string;
  occurredAt: Date;
  correlationId: string | null;
  causationId: string | null;
  /** The same business fact is never emitted twice (unique per organisation). */
  idempotencyKey: string;
  payload: P;
}

export interface EmitEventInput<P = unknown> {
  eventType: string;
  eventVersion?: number;
  aggregateType: string;
  aggregateId: string;
  idempotencyKey: string;
  payload: P;
  correlationId?: string | null;
  causationId?: string | null;
}

/** Registered event contracts: payloads are validated when emitted and when delivered. */
export interface EventContract<P> {
  eventType: string;
  eventVersion: number;
  aggregateType: string;
  payload: ZodType<P>;
  description: string;
}

const contracts = new Map<string, EventContract<unknown>>();

export function defineEvent<P>(contract: EventContract<P>): EventContract<P> {
  const key = `${contract.eventType}@${String(contract.eventVersion)}`;
  if (contracts.has(key)) throw new Error(`Event contract ${key} is defined twice`);
  contracts.set(key, contract);
  return contract;
}

export function contractFor(eventType: string, eventVersion: number): EventContract<unknown> | undefined {
  return contracts.get(`${eventType}@${String(eventVersion)}`);
}

/** The event catalogue (for docs/api/API_SPECIFICATION.md and tests). */
export function eventCatalogue(): EventContract<unknown>[] {
  return [...contracts.values()].sort((a, b) => a.eventType.localeCompare(b.eventType));
}
