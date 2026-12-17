import type { TenantDb } from '../../../database/prisma-client.js';
import type { AuditLog } from '../../../generated/tenant/client.js';
import { toJsonObject } from '../../../common/utils/json.js';

export interface AuditFilter {
  organisationId: number;
  entityType?: string | undefined;
  entityId?: string | undefined;
  action?: string | undefined;
  from?: Date | undefined;
  to?: Date | undefined;
}

export interface NewAuditRow {
  organisationId: number;
  actorType: 'user' | 'system' | 'platform';
  actorUserId: string | null;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId: string | null;
  ip: string | null;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  metadata: Record<string, unknown> | null;
}

/** Database access for the append-only audit log (organisation database). */
export class AuditRepository {
  async insert(db: TenantDb, row: NewAuditRow): Promise<void> {
    const { changes, metadata, ...rest } = row;
    await db.auditLog.create({
      data: { ...rest, ...(changes ? { changes: toJsonObject(changes) } : {}), ...(metadata ? { metadata: toJsonObject(metadata) } : {}) },
    });
  }

  private where(f: AuditFilter) {
    return {
      organisationId: f.organisationId,
      ...(f.entityType ? { entityType: f.entityType } : {}),
      ...(f.entityId ? { entityId: f.entityId } : {}),
      ...(f.action ? { action: f.action } : {}),
      ...(f.from || f.to ? { occurredAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
    };
  }

  async list(db: TenantDb, filter: AuditFilter, page: { skip: number; take: number }): Promise<{ rows: AuditLog[]; total: number }> {
    const where = this.where(filter);
    const [rows, total] = await Promise.all([
      db.auditLog.findMany({ where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], skip: page.skip, take: page.take }),
      db.auditLog.count({ where }),
    ]);
    return { rows, total };
  }

  find(db: TenantDb, organisationId: number, id: string): Promise<AuditLog | null> {
    return db.auditLog.findFirst({ where: { organisationId, id } });
  }
}
