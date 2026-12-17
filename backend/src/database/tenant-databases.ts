import { serviceUnavailable } from '../common/errors/app-error.js';
import type { Logger } from '../common/logging/logger.js';
import { databaseUrlFor } from './ddl.js';
import { readAppliedMigrations } from './migrations/migration-state.js';
import { createTenantClient, type TenantClient } from './prisma-client.js';

export interface TenantDatabaseOptions {
  baseUrl: string;
  prefix: string;
  poolSize: number;
  maxActive: number;
  idleMs: number;
  statementTimeoutMs: number;
  slowQueryMs: number;
  /** Names of the tenant migrations this code expects, in order. */
  expectedMigrations: readonly string[];
}

interface Entry {
  client: TenantClient;
  lastUsed: number;
}

/**
 * Hands out one Prisma client (with its own small connection pool) per
 * organisation database. Clients are opened on first use, evicted
 * least-recently-used beyond `maxActive` and closed after `idleMs` unused.
 * A database whose applied migrations differ from what this code expects is
 * refused with 503, so a half-migrated organisation is never served.
 */
export class TenantDatabaseManager {
  private readonly entries = new Map<number, Entry>();
  private readonly opening = new Map<number, Promise<Entry>>();
  private readonly sweeper: NodeJS.Timeout;

  constructor(
    private readonly opts: TenantDatabaseOptions,
    private readonly logger: Logger,
  ) {
    this.sweeper = setInterval(() => void this.closeIdle(), Math.min(opts.idleMs, 60_000));
    this.sweeper.unref();
  }

  dbNameFor(organisationId: number): string {
    if (!Number.isSafeInteger(organisationId) || organisationId <= 0) {
      throw new Error(`Invalid organisation id: ${String(organisationId)}`);
    }
    return `${this.opts.prefix}${String(organisationId)}`;
  }

  urlFor(organisationId: number): string {
    return databaseUrlFor(this.opts.baseUrl, this.dbNameFor(organisationId));
  }

  async get(organisationId: number): Promise<TenantClient> {
    const existing = this.entries.get(organisationId);
    if (existing) {
      existing.lastUsed = Date.now();
      return existing.client;
    }
    let pending = this.opening.get(organisationId);
    if (!pending) {
      pending = this.open(organisationId).finally(() => this.opening.delete(organisationId));
      this.opening.set(organisationId, pending);
    }
    return (await pending).client;
  }

  private async open(organisationId: number): Promise<Entry> {
    const url = this.urlFor(organisationId);
    const state = await readAppliedMigrations(url).catch((err: unknown) => {
      this.logger.error({ organisationId, err: { message: (err as Error).message } }, 'cannot read tenant migration state');
      throw serviceUnavailable('This organisation is temporarily unavailable. Please retry shortly.');
    });
    const applied = state.filter((m) => m.finished).map((m) => m.name);
    const expected = this.opts.expectedMigrations;
    const matches = applied.length === expected.length && applied.every((name, i) => name === expected[i]);
    if (!matches || state.some((m) => !m.finished)) {
      this.logger.error({ organisationId, applied, expected }, 'tenant database schema does not match this release; refusing to serve');
      throw serviceUnavailable('This organisation is being upgraded. Please retry shortly.');
    }

    const client = createTenantClient(
      {
        url,
        poolSize: this.opts.poolSize,
        statementTimeoutMs: this.opts.statementTimeoutMs,
        slowQueryMs: this.opts.slowQueryMs,
        applicationName: 'correm-books-tenant',
        logContext: { organisationId },
      },
      this.logger,
    );
    const entry: Entry = { client, lastUsed: Date.now() };
    this.entries.set(organisationId, entry);
    await this.evictBeyondLimit();
    return entry;
  }

  private async evictBeyondLimit(): Promise<void> {
    if (this.entries.size <= this.opts.maxActive) return;
    const byAge = [...this.entries.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    const excess = byAge.slice(0, this.entries.size - this.opts.maxActive);
    await Promise.all(excess.map(([id]) => this.close(id)));
  }

  private async closeIdle(): Promise<void> {
    const cutoff = Date.now() - this.opts.idleMs;
    const idle = [...this.entries.entries()].filter(([, e]) => e.lastUsed < cutoff).map(([id]) => id);
    await Promise.all(idle.map((id) => this.close(id)));
  }

  /** Closes an organisation's client; in-flight queries finish first. */
  async close(organisationId: number): Promise<void> {
    const entry = this.entries.get(organisationId);
    if (!entry) return;
    this.entries.delete(organisationId);
    await entry.client.$disconnect().catch((err: unknown) => {
      this.logger.warn({ organisationId, err: { message: (err as Error).message } }, 'error closing tenant client');
    });
  }

  get activeCount(): number {
    return this.entries.size;
  }

  async closeAll(): Promise<void> {
    clearInterval(this.sweeper);
    await Promise.all([...this.entries.keys()].map((id) => this.close(id)));
  }
}
