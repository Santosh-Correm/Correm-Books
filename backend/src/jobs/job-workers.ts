import { UnrecoverableError, Worker, type Job } from 'bullmq';
import type { AppConfig } from '../config/env.js';
import { bullConnection } from '../config/redis.js';
import { DiscardJobError, createProcessor, type ProcessorDeps } from './processors/job-processors.js';
import { QUEUES } from './queues/queue-names.js';
import { registerSchedules } from './schedulers/schedules.js';

export interface JobWorkers {
  workers: Worker[];
  close: () => Promise<void>;
}

/**
 * Consumer side: one BullMQ worker per queue. Every job is validated, logged
 * with its id and organisation, retried with backoff on failure, and dropped
 * (UnrecoverableError) when retrying cannot help.
 */
export async function startJobWorkers(config: AppConfig, deps: ProcessorDeps, opts: { schedules?: boolean } = {}): Promise<JobWorkers> {
  const process = createProcessor(deps);
  const run = async (job: Job) => {
    const log = deps.logger.child({ jobId: job.id, job: job.name, queue: job.queueName, attempt: job.attemptsMade + 1 });
    const started = Date.now();
    try {
      const result = await process(job);
      log.debug({ durationMs: Date.now() - started }, 'job completed');
      return result;
    } catch (err) {
      if (err instanceof DiscardJobError) {
        log.warn({ reason: err.message }, 'job discarded');
        throw new UnrecoverableError(err.message);
      }
      log.error({ durationMs: Date.now() - started, err: { message: (err as Error).message } }, 'job failed');
      throw err;
    }
  };

  const workers = [QUEUES.outbox, QUEUES.maintenance].map((name) => {
    const worker = new Worker(name, run, {
      connection: bullConnection(config),
      prefix: config.redis.keyPrefix,
      concurrency: config.jobs.concurrency,
    });
    worker.on('error', (err) => {
      deps.logger.warn({ queue: name, err: { message: err.message } }, 'worker connection error');
    });
    return worker;
  });
  if (opts.schedules !== false) await registerSchedules(deps.queues);

  return {
    workers,
    close: async () => {
      await Promise.all(workers.map((w) => w.close()));
    },
  };
}
