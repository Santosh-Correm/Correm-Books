import { PrismaPg } from '@prisma/adapter-pg';
import type { Logger } from '../common/logging/logger.js';
import { PrismaClient as ControlPrismaClient, Prisma as ControlPrisma } from '../generated/control/client.js';
import { PrismaClient as TenantPrismaClient, Prisma as TenantPrisma } from '../generated/tenant/client.js';

/**
 * Prisma clients. There are two generated clients because there are two kinds
 * of database: one control database, and one database per organisation (all
 * with the tenant schema). Both use the node-postgres driver adapter.
 */

export { ControlPrisma, TenantPrisma };
export type ControlClient = ControlPrismaClient;
export type TenantClient = TenantPrismaClient;
/** Handle passed to an interactive transaction callback on a tenant database. */
export type TenantTx = TenantPrisma.TransactionClient;
/** Anything that can run tenant queries: the client itself or an open transaction. */
export type TenantDb = TenantClient | TenantTx;
export type ControlTx = ControlPrisma.TransactionClient;

export interface ClientSettings {
  url: string;
  poolSize: number;
  statementTimeoutMs: number;
  slowQueryMs: number;
  applicationName: string;
  /** Bound into log lines for this client (e.g. organisationId). */
  logContext?: Record<string, unknown>;
}

function adapterFor(settings: ClientSettings, logger: Logger): PrismaPg {
  return new PrismaPg(
    {
      connectionString: settings.url,
      max: settings.poolSize,
      statement_timeout: settings.statementTimeoutMs,
      application_name: settings.applicationName,
      connectionTimeoutMillis: 10_000,
      idleTimeoutMillis: 30_000,
    },
    {
      // Without these listeners a dropped idle connection would crash the process.
      onPoolError: (err) => {
        logger.error({ ...settings.logContext, err: { message: err.message } }, 'postgres pool error');
      },
      onConnectionError: (err) => {
        logger.error({ ...settings.logContext, err: { message: err.message } }, 'postgres connection error');
      },
    },
  );
}

/** Logs slow queries with their SQL text and duration; parameters are never logged. */
function watchSlowQueries(
  client: { $on: (event: 'query', cb: (e: { query: string; duration: number }) => void) => void },
  settings: ClientSettings,
  logger: Logger,
): void {
  client.$on('query', (e) => {
    if (e.duration >= settings.slowQueryMs) {
      logger.warn({ ...settings.logContext, durationMs: e.duration, sql: e.query.slice(0, 2000) }, 'slow query');
    }
  });
}

const LOG_OPTIONS = [
  { emit: 'event', level: 'query' },
  { emit: 'event', level: 'warn' },
] as const;

export function createControlClient(settings: ClientSettings, logger: Logger): ControlClient {
  const client = new ControlPrismaClient({ adapter: adapterFor(settings, logger), log: [...LOG_OPTIONS] });
  watchSlowQueries(client, settings, logger);
  return client;
}

export function createTenantClient(settings: ClientSettings, logger: Logger): TenantClient {
  const client = new TenantPrismaClient({ adapter: adapterFor(settings, logger), log: [...LOG_OPTIONS] });
  watchSlowQueries(client, settings, logger);
  return client;
}
