import { ConfigError, loadConfig, loadDotEnvIfPresent } from './config/env.js';
import { startJobWorkers } from './jobs/job-workers.js';
import { createRuntime } from './runtime.js';

/**
 * Background job process (BullMQ): outbox delivery, housekeeping and, as
 * modules arrive, recurring documents, reminders, PDFs, emails, imports and
 * webhooks. Runs from the same image as the gateway with `node dist/worker.js`.
 */
async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const config = loadConfig();
  const runtime = await createRuntime(config);
  const { logger } = runtime;
  const workers = await startJobWorkers(config, {
    control: runtime.control,
    organisations: runtime.organisations,
    tenants: runtime.tenants,
    sessions: runtime.services.sessions,
    dispatcher: runtime.dispatcher,
    queues: runtime.queues,
    logger,
  });
  logger.info({ concurrency: config.jobs.concurrency, version: config.app.version }, `${config.app.name} worker started`);

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'worker shutting down (finishing active jobs)');
    workers
      .close()
      .then(() => runtime.close())
      .then(
        () => process.exit(0),
        () => process.exit(1),
      );
    setTimeout(() => process.exit(1), 30_000).unref();
  };
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
}

main().catch((err: unknown) => {
  const message = err instanceof ConfigError ? err.message : `Fatal start-up error: ${(err as Error).message}`;
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
