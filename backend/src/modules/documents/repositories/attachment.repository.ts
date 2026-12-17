import type { TenantDb } from '../../../database/prisma-client.js';
import type { Attachment, AttachmentEntity, Prisma } from '../../../generated/tenant/client.js';

export class AttachmentRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<Attachment | null> {
    return db.attachment.findFirst({ where: { id, organisationId } });
  }

  listFor(db: TenantDb, organisationId: number, entityType: AttachmentEntity, entityId: string): Promise<Attachment[]> {
    return db.attachment.findMany({ where: { organisationId, entityType, entityId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  }

  countFor(db: TenantDb, organisationId: number, entityType: AttachmentEntity, entityId: string): Promise<number> {
    return db.attachment.count({ where: { organisationId, entityType, entityId } });
  }

  create(db: TenantDb, data: Prisma.AttachmentUncheckedCreateInput): Promise<Attachment> {
    return db.attachment.create({ data });
  }

  async delete(db: TenantDb, organisationId: number, id: string): Promise<number> {
    return (await db.attachment.deleteMany({ where: { id, organisationId } })).count;
  }
}
