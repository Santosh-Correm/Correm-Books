import { notFound } from '../../../common/errors/app-error.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import type { TenantDb } from '../../../database/prisma-client.js';
import type { Actor } from '../../../database/tenant-context.js';
import type { AuditLog } from '../../../generated/tenant/client.js';
import { AuditRepository, type AuditFilter } from '../repositories/audit.repository.js';

export interface AuditEntry {
  action: string;
  entityType: string;
  entityId?: string | number | null;
  changes?: Record<string, { from: unknown; to: unknown }> | null;
  metadata?: Record<string, unknown> | null;
}

/** Field-level change record between two versions of an entity (only changed fields). */
export function diffFields<T extends Record<string, unknown>>(
  before: T,
  after: T,
  fields: readonly (keyof T & string)[],
): Record<string, { from: unknown; to: unknown }> | null {
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const f of fields) {
    if (JSON.stringify(before[f]) !== JSON.stringify(after[f])) changes[f] = { from: before[f], to: after[f] };
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

/**
 * Audit history of an organisation. Cross-module service: every module records
 * its business changes here. Pass the open transaction when auditing a change,
 * so the change and its audit record commit (or roll back) together.
 */
export class AuditService {
  constructor(private readonly repo = new AuditRepository()) {}

  async record(db: TenantDb, organisationId: number, actor: Actor, entry: AuditEntry): Promise<void> {
    await this.repo.insert(db, {
      organisationId,
      actorType: actor.type,
      actorUserId: actor.userId,
      actorName: actor.name,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
      requestId: actor.requestId,
      ip: actor.ip,
      changes: entry.changes ?? null,
      metadata: entry.metadata ?? null,
    });
  }

  list(db: TenantDb, filter: AuditFilter, page: PageQuery): Promise<{ rows: AuditLog[]; total: number }> {
    return this.repo.list(db, filter, { skip: offsetOf(page), take: page.pageSize });
  }

  async get(db: TenantDb, organisationId: number, id: string): Promise<AuditLog> {
    const row = await this.repo.find(db, organisationId, id);
    if (!row) throw notFound('Audit entry');
    return row;
  }
}

/** The shared instance other modules use (stateless). */
export const auditService = new AuditService();
