import type { Request } from 'express';
import type { TenantClient, TenantDb } from '../../database/prisma-client.js';
import type { Actor } from '../../database/tenant-context.js';
import { actorOf, tenantOf } from '../../platform/permissions/access.middleware.js';
import { AppError, notFound } from '../errors/app-error.js';

/**
 * What every business service needs to act for a request: the organisation's
 * own database, its id (resolved from the session — never from client
 * input), and who is acting (for audit and posting records).
 */
export interface ServiceContext {
  db: TenantClient;
  organisationId: number;
  actor: Actor;
}

/** The same context inside an open transaction. */
export interface TxContext extends Omit<ServiceContext, 'db'> {
  db: TenantDb;
}

export function contextOf(req: Request): ServiceContext {
  const tenant = tenantOf(req);
  return { db: tenant.db, organisationId: tenant.organisation.id, actor: actorOf(req) };
}

/**
 * Optimistic concurrency: an update guarded by `version` that changed nothing
 * means another request changed (or removed) the record first.
 */
export function assertVersionedUpdate(count: number, exists: boolean, entity: string): void {
  if (count === 1) return;
  if (!exists) throw notFound(entity);
  throw new AppError(409, 'CONCURRENT_UPDATE', `${entity} was changed by someone else. Reload it and try again.`);
}
