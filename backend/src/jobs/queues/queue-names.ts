import { z } from 'zod';

/** BullMQ queues. Each organisation-scoped job carries the internal organisation id. */
export const QUEUES = {
  /** Delivery of transactional-outbox events to event handlers. */
  outbox: 'outbox',
  /** Housekeeping and safety-net sweeps. */
  maintenance: 'maintenance',
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const JOBS = {
  outboxDispatch: 'outbox.dispatch',
  outboxSweep: 'outbox.sweep',
  housekeeping: 'housekeeping',
  /** Creates the invoices and bills that recurring profiles have due. */
  recurringSweep: 'recurring.sweep',
} as const;

/** Job payloads are validated by the worker before anything runs. */
export const JobPayloads = {
  [JOBS.outboxDispatch]: z.object({ organisationId: z.number().int().positive() }).strict(),
  [JOBS.outboxSweep]: z.object({}).strict(),
  [JOBS.housekeeping]: z.object({}).strict(),
  [JOBS.recurringSweep]: z.object({}).strict(),
} as const;
