import { TenantPrisma, type TenantClient, type TenantTx } from './prisma-client.js';

export type IsolationLevel = 'ReadCommitted' | 'RepeatableRead' | 'Serializable';

export interface TransactionSettings {
  timeoutMs: number;
  maxWaitMs: number;
}

export interface TransactionOptions {
  isolationLevel?: IsolationLevel;
  /** Longer limit for known bulk operations (imports); defaults to the configured timeout. */
  timeoutMs?: number;
  /**
   * How many times to re-run the whole transaction after a serialization
   * failure or deadlock (Prisma P2034). Safe because a failed transaction has
   * rolled back completely; `work` must not have effects outside the database.
   */
  retries?: number;
}

let defaults: TransactionSettings = { timeoutMs: 30_000, maxWaitMs: 10_000 };

/** Set once at start-up from configuration (DB_TRANSACTION_TIMEOUT_MS, DB_TRANSACTION_MAX_WAIT_MS). */
export function configureTransactions(settings: TransactionSettings): void {
  defaults = { ...settings };
}

export function isRetryableTransactionError(err: unknown): boolean {
  return err instanceof TenantPrisma.PrismaClientKnownRequestError && err.code === 'P2034';
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The only way business code opens a tenant transaction: explicit timeouts
 * (Prisma's default of 5 s is too short for postings), an explicit isolation
 * level, and bounded retries with jitter for serialization conflicts.
 */
export async function inTransaction<T>(db: TenantClient, work: (tx: TenantTx) => Promise<T>, options: TransactionOptions = {}): Promise<T> {
  const isolationLevel = TenantPrisma.TransactionIsolationLevel[options.isolationLevel ?? 'ReadCommitted'];
  const retries = options.retries ?? 0;
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(work, { isolationLevel, timeout: options.timeoutMs ?? defaults.timeoutMs, maxWait: defaults.maxWaitMs });
    } catch (err) {
      if (attempt >= retries || !isRetryableTransactionError(err)) throw err;
      await sleep(20 * 2 ** attempt + Math.floor(Math.random() * 25));
    }
  }
}
