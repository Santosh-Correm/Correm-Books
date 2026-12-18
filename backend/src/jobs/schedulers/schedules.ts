import type { JobQueues } from '../queues/job-queues.js';
import { JOBS, QUEUES } from '../queues/queue-names.js';

/** Repeating jobs. upsertJobScheduler is idempotent, so every worker start may call this. */
export async function registerSchedules(queues: JobQueues): Promise<void> {
  const maintenance = queues.queue(QUEUES.maintenance);
  await maintenance.upsertJobScheduler('housekeeping', { every: 10 * 60_000 }, { name: JOBS.housekeeping, data: {} });
  await maintenance.upsertJobScheduler('outbox-sweep', { every: 30_000 }, { name: JOBS.outboxSweep, data: {} });
  // Recurring profiles are dated, so a 15-minute pass is ample; each occurrence is made at most once.
  await maintenance.upsertJobScheduler('recurring-sweep', { every: 15 * 60_000 }, { name: JOBS.recurringSweep, data: {} });
}
