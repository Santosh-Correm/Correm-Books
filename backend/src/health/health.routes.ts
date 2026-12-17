import { Router } from 'express';
import type { Logger } from '../common/logging/logger.js';
import type { AppConfig } from '../config/env.js';
import { readAppliedMigrations } from '../database/migrations/migration-state.js';
import { compareMigrations } from '../database/migrations/migration-state.js';
import type { PrismaMigrator } from '../database/migrations/prisma-migrator.js';

const CACHE_MS = 5_000;

type Check = 'ok' | 'error' | 'pending';

/**
 * Suite rule: "/health … returning 200 when the app and its database are ready".
 *  GET /health       readiness: control database reachable and fully migrated, Redis reachable
 *  GET /health/live  liveness: the process is serving requests
 * The deploy script's health check and automatic rollback rely on /health.
 */
export function healthRouter(deps: {
  config: AppConfig;
  controlMigrator: PrismaMigrator;
  pingRedis: () => Promise<boolean>;
  logger: Logger;
}): Router {
  const router = Router();
  let cached: { at: number; status: number; body: object } | null = null;

  async function evaluate(): Promise<{ status: number; body: object }> {
    let database: Check = 'ok';
    let migrations: Check = 'ok';
    let redis: Check = 'ok';
    try {
      const report = compareMigrations(deps.controlMigrator.files, await readAppliedMigrations(deps.config.db.controlUrl));
      if (report.pending.length > 0) migrations = 'pending';
      if (report.failed.length > 0 || report.modified.length > 0 || report.unknown.length > 0) migrations = 'error';
    } catch (err) {
      database = 'error';
      deps.logger.warn({ code: (err as { code?: string }).code }, 'health check: database unavailable');
    }
    if (!(await deps.pingRedis())) {
      redis = 'error';
      deps.logger.warn('health check: redis unavailable');
    }
    const ok = database === 'ok' && migrations === 'ok' && redis === 'ok';
    return {
      status: ok ? 200 : 503,
      body: ok
        ? { status: 'ok', app: deps.config.app.id, version: deps.config.app.version }
        : { status: 'unavailable', checks: { database, migrations, redis } },
    };
  }

  router.get('/health', async (_req, res) => {
    if (!cached || Date.now() - cached.at > CACHE_MS) cached = { at: Date.now(), ...(await evaluate()) };
    res.setHeader('Cache-Control', 'no-store');
    res.status(cached.status).json(cached.body);
  });

  router.get('/health/live', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ status: 'ok' });
  });

  return router;
}
