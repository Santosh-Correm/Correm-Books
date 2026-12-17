import type { AppConfig } from '../../../config/env.js';
import type { TenantContext } from '../../../database/tenant-context.js';
import type { Session } from '../../../generated/control/client.js';
import type { AuditLog } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import { permissionsOf } from '../../../platform/permissions/permissions.js';

export const MeDto = z
  .object({
    user: z.object({ id: z.string(), name: z.string(), email: z.string() }),
    organisation: z.object({ id: z.string(), name: z.string() }),
    role: z.string().openapi({ example: 'accountant' }),
    permissions: z.record(z.string(), z.array(z.string())),
    session: z.object({ id: z.string(), authMethod: z.string(), idleExpiresAt: z.string(), absoluteExpiresAt: z.string() }),
    app: z.object({ id: z.string(), name: z.string(), version: z.string() }),
    suite: z.object({ noAccessUrl: z.string().nullable(), logoutUrl: z.string().nullable() }),
  })
  .openapi('Me');

export const AuditEntryDto = z
  .object({
    id: z.uuid(),
    occurredAt: z.string(),
    actorType: z.string(),
    actorUserId: z.string().nullable(),
    actorName: z.string().nullable(),
    action: z.string(),
    entityType: z.string(),
    entityId: z.string().nullable(),
    requestId: z.string().nullable(),
    ip: z.string().nullable(),
    changes: z.record(z.string(), z.object({ from: z.unknown(), to: z.unknown() })).nullable(),
    metadata: z.record(z.string(), z.unknown()).nullable(),
  })
  .openapi('AuditEntry');

export const SessionDto = z
  .object({
    id: z.string(),
    current: z.boolean(),
    authMethod: z.string(),
    createdAt: z.string(),
    lastSeenAt: z.string(),
    idleExpiresAt: z.string(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
  })
  .openapi('Session');

export function toMeDto(t: TenantContext, session: Session | undefined, config: AppConfig): z.infer<typeof MeDto> {
  return {
    user: { id: t.user.platformUserId, name: t.user.displayName, email: t.user.email },
    organisation: { id: t.organisation.platformOrgId, name: t.organisation.name },
    role: t.role,
    permissions: permissionsOf(t.role),
    session: {
      id: session?.id ?? '',
      authMethod: session?.authMethod ?? '',
      idleExpiresAt: session?.idleExpiresAt.toISOString() ?? '',
      absoluteExpiresAt: session?.absoluteExpiresAt.toISOString() ?? '',
    },
    app: { id: config.app.id, name: config.app.name, version: config.app.version },
    suite: { noAccessUrl: config.suite.noAccessUrl ?? null, logoutUrl: config.suite.logoutUrl ?? null },
  };
}

export function toAuditEntryDto(row: AuditLog): z.infer<typeof AuditEntryDto> {
  return {
    id: row.id,
    occurredAt: row.occurredAt.toISOString(),
    actorType: row.actorType,
    actorUserId: row.actorUserId,
    actorName: row.actorName,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    requestId: row.requestId,
    ip: row.ip,
    changes: (row.changes ?? null) as z.infer<typeof AuditEntryDto>['changes'],
    metadata: (row.metadata ?? null) as z.infer<typeof AuditEntryDto>['metadata'],
  };
}

export function toSessionDto(s: Session, currentId: string | undefined): z.infer<typeof SessionDto> {
  return {
    id: s.id,
    current: s.id === currentId,
    authMethod: s.authMethod,
    createdAt: s.createdAt.toISOString(),
    lastSeenAt: s.lastSeenAt.toISOString(),
    idleExpiresAt: s.idleExpiresAt.toISOString(),
    ip: s.ip,
    userAgent: s.userAgent,
  };
}
