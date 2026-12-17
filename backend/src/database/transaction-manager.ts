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
    const queue: AfterCommit[] = [];
    let result: T;
    try {
      result = await db.$transaction(
        (tx) => {
          afterCommitQueues.set(tx, queue);
          return work(tx);
        },
        { isolationLevel, timeout: options.timeoutMs ?? defaults.timeoutMs, maxWait: defaults.maxWaitMs },
      );
    } catch (err) {
      if (attempt >= retries || !isRetryableTransactionError(err)) throw err;
      await sleep(20 * 2 ** attempt + Math.floor(Math.random() * 25));
      continue;
    }
    for (const task of queue) {
      try {
        await task();
      } catch (err) {
        afterCommitErrorHandler(err);
      }
    }
    return result;
  }
}

// ---- after-commit work ----------------------------------------------------------------

type AfterCommit = () => Promise<void>;
const afterCommitQueues = new WeakMap<object, AfterCommit[]>();
let afterCommitErrorHandler: (err: unknown) => void = () => undefined;

/** Where failures of after-commit work are reported (set at start-up; they never fail the request). */
export function onAfterCommitError(handler: (err: unknown) => void): void {
  afterCommitErrorHandler = handler;
}

/**
 * Runs `task` once the transaction `tx` has committed, and never if it rolls
 * back — for effects outside the database that must follow a committed change
 * (deleting files whose rows were deleted). Must be called inside a
 * transaction opened by inTransaction.
 */
export function afterCommit(tx: TenantTx | TenantClient, task: AfterCommit): void {
  const queue = afterCommitQueues.get(tx);
  if (!queue) throw new Error('afterCommit() needs a transaction opened by inTransaction()');
  queue.push(task);
}
