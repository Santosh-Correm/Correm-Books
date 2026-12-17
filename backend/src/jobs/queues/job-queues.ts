import { Queue, type JobsOptions } from 'bullmq';
import type { Logger } from '../../common/logging/logger.js';
import type { AppConfig } from '../../config/env.js';
import { bullConnection } from '../../config/redis.js';
import { JOBS, QUEUES, type QueueName } from './queue-names.js';

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2000 },
  // Keep a bounded history for monitoring; failed jobs stay longer for diagnosis.
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
};

/**
 * Producer side of the job system. Enqueueing is best effort by design:
 * business data and its events are already committed in PostgreSQL (outbox),
 * and the scheduled sweep picks up anything whose nudge was lost.
 */
export class JobQueues {
  private readonly queues = new Map<QueueName, Queue>();

  constructor(
    private readonly config: Pick<AppConfig, 'redis'>,
    private readonly logger: Logger,
  ) {}

  queue(name: QueueName): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, {
        connection: bullConnection(this.config),
        prefix: this.config.redis.keyPrefix,
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      });
      q.on('error', (err) => {
        this.logger.warn({ queue: name, err: { message: err.message } }, 'queue connection error');
      });
      this.queues.set(name, q);
    }
    return q;
  }

  /** Asks a worker to deliver an organisation's pending outbox events. Never throws. */
  async nudgeOutbox(organisationId: number): Promise<void> {
    try {
      // One waiting dispatch per organisation is enough: the dispatcher drains the outbox.
      await this.queue(QUEUES.outbox).add(JOBS.outboxDispatch, { organisationId }, { jobId: `outbox-${String(organisationId)}`, attempts: 3 });
    } catch (err) {
      this.logger.warn({ organisationId, err: { message: (err as Error).message } }, 'could not enqueue outbox dispatch; the sweep will retry');
    }
  }

  async close(): Promise<void> {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
    this.queues.clear();
  }
}
