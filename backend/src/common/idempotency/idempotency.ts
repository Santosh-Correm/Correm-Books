import type { Request } from 'express';
import type { TenantClient, TenantTx } from '../../database/prisma-client.js';
import { inTransaction } from '../../database/transaction-manager.js';
import { AppError } from '../errors/app-error.js';
import { sha256Hex } from '../security/crypto.js';

export const IDEMPOTENCY_HEADER = 'idempotency-key';
const KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

/** Reads the Idempotency-Key header; financial operations require it. */
export function readIdempotencyKey(req: Request): string {
  const key = req.get(IDEMPOTENCY_HEADER);
  if (!key) throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Idempotency-Key header is required for this operation.');
  if (!KEY_RE.test(key)) throw new AppError(400, 'BAD_REQUEST', 'Idempotency-Key must be 8-128 characters of A-Z, a-z, 0-9, "_" or "-".');
  return key;
}

/** JSON with object keys sorted, so semantically identical bodies hash identically. */
export function stableStringify(value: unknown): string {
  // JSON.stringify(undefined) returns undefined at runtime despite its string return type.
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

export function requestFingerprint(operation: string, body: unknown): string {
  return sha256Hex(`${operation}\n${stableStringify(body)}`);
}

export interface IdempotencyScope {
  organisationId: number;
  userId: string;
  key: string;
  /** Stable operation name, e.g. "customer-payments.create". */
  operation: string;
  requestHash: string;
  ttlHours?: number;
}

export interface IdempotentResult<T> {
  status: number;
  body: T;
  replayed: boolean;
}

/**
 * Runs `work` exactly once per idempotency key. The key is claimed, the work is
 * done and its response is stored in ONE transaction, so:
 *  - a retry after success replays the stored response (no second payment),
 *  - a concurrent duplicate waits on the key's row lock, then replays,
 *  - if the work fails, everything rolls back and the key is free to retry,
 *  - reusing a key for a different request is rejected (422).
 */
export async function runIdempotent<T>(
  db: TenantClient,
  scope: IdempotencyScope,
  work: (tx: TenantTx) => Promise<{ status: number; body: T }>,
): Promise<IdempotentResult<T>> {
  return inTransaction(db, async (tx) => {
    const id = { organisationId: scope.organisationId, key: scope.key };
    // INSERT … ON CONFLICT DO NOTHING: blocks behind a concurrent claim of the same key until it commits.
    const claimed = await tx.idempotencyKey.createMany({
      data: [
        {
          ...id,
          userId: scope.userId,
          operation: scope.operation,
          requestHash: scope.requestHash,
          responseStatus: 0,
          responseBody: {},
          expiresAt: new Date(Date.now() + (scope.ttlHours ?? 24) * 3_600_000),
        },
      ],
      skipDuplicates: true,
    });

    if (claimed.count === 0) {
      const existing = await tx.idempotencyKey.findUnique({ where: { organisationId_key: id } });
      if (!existing) throw new AppError(409, 'CONFLICT', 'Idempotency key is in use; retry the request.');
      if (existing.requestHash !== scope.requestHash || existing.userId !== scope.userId || existing.operation !== scope.operation) {
        throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different request.');
      }
      return { status: existing.responseStatus, body: existing.responseBody as T, replayed: true };
    }

    const result = await work(tx);
    await tx.idempotencyKey.update({
      where: { organisationId_key: id },
      data: { responseStatus: result.status, responseBody: result.body as object },
    });
    return { ...result, replayed: false };
  });
}
