import type { Request, Response } from 'express';
import { AppError } from '../errors/app-error.js';
import { readIdempotencyKey, requestFingerprint, runIdempotent } from '../idempotency/idempotency.js';
import { contextOf, type TxContext } from './context.js';
import type { EndpointResult } from './endpoint.js';

export const IDEMPOTENT_REPLAY_HEADER = 'Idempotent-Replayed';

/**
 * Runs a financial create exactly once per Idempotency-Key (header required).
 * The key claim, the business work and the stored response share one
 * transaction: a retry after success gets the original response (marked with
 * the Idempotent-Replayed header) and never a second posting.
 */
export async function idempotentCreate(req: Request, res: Response, operation: string, body: unknown, work: (txc: TxContext) => Promise<unknown>): Promise<EndpointResult> {
  const ctx = contextOf(req);
  const key = readIdempotencyKey(req);
  if (!ctx.actor.userId) throw new AppError(401, 'UNAUTHENTICATED', 'A signed-in user is required.');
  const result = await runIdempotent(
    ctx.db,
    { organisationId: ctx.organisationId, userId: ctx.actor.userId, key, operation, requestHash: requestFingerprint(operation, body) },
    async (tx) => ({ status: 201, body: await work({ ...ctx, db: tx }) }),
  );
  if (result.replayed) res.setHeader(IDEMPOTENT_REPLAY_HEADER, 'true');
  return { data: result.body };
}
