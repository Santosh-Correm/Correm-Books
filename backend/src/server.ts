import { ConfigError, loadConfig, loadDotEnvIfPresent } from './config/env.js';
import { isUpToDate } from './database/migrations/migration-state.js';
import { createRuntime } from './runtime.js';

/** API gateway process. Background jobs run in a separate process (src/worker.ts). */
async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const config = loadConfig();
  const runtime = await createRuntime(config);
  const { logger } = runtime;

  // Report — never apply — pending control migrations: production changes need owner approval.
  const report = await runtime.controlMigrator.status(config.db.controlUrl);
  if (!isUpToDate(report)) {
    logger.error(
      { pending: report.pending.map((m) => m.name), failed: report.failed, modified: report.modified, unknown: report.unknown },
      'control database is not at the expected schema version; /health reports unavailable until "npm run migrate -- up" is approved and run',
    );
  }

  const server = runtime.app.listen(config.server.port, config.server.host, () => {
    logger.info(
      { host: config.server.host, port: config.server.port, authMode: config.auth.mode, version: config.app.version },
      `${config.app.name} gateway listening`,
    );
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    logger.info({ signal }, 'shutting down');
    server.close(() => {
      runtime.close().then(
        () => process.exit(0),
        () => process.exit(1),
      );
    });
    setTimeout(() => process.exit(1), 15_000).unref();
  };
  process.on('SIGTERM', () => {
    shutdown('SIGTERM');
  });
  process.on('SIGINT', () => {
    shutdown('SIGINT');
  });
}

main().catch((err: unknown) => {
  // Logger may not exist yet (bad configuration), so report on stderr.
  const message = err instanceof ConfigError ? err.message : `Fatal start-up error: ${(err as Error).message}`;
  process.stderr.write(`${message}\n`);
  process.exit(1);
});
