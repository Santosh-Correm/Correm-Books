import type { ControlClient } from '../../database/prisma-client.js';
import type { Organisation, OrganisationStatus } from '../../generated/control/client.js';

/** Database access for the organisation registry (control database). */
export class OrganisationRepository {
  constructor(private readonly db: ControlClient) {}

  findByPlatformId(platformOrgId: string): Promise<Organisation | null> {
    return this.db.organisation.findUnique({ where: { platformOrgId } });
  }

  findActiveByPlatformId(platformOrgId: string): Promise<Organisation | null> {
    return this.db.organisation.findFirst({ where: { platformOrgId, status: 'active' } });
  }

  insertProvisioning(platformOrgId: string, name: string): Promise<Organisation> {
    return this.db.organisation.create({ data: { platformOrgId, name, status: 'provisioning' } });
  }

  rename(id: number, name: string): Promise<Organisation> {
    return this.db.organisation.update({ where: { id }, data: { name } });
  }

  activate(id: number, dbName: string): Promise<Organisation> {
    return this.db.organisation.update({ where: { id }, data: { status: 'active', dbName, provisionedAt: new Date() } });
  }

  setStatus(id: number, status: OrganisationStatus): Promise<Organisation> {
    return this.db.organisation.update({ where: { id }, data: { status } });
  }

  markDeleted(id: number, at: Date): Promise<Organisation> {
    return this.db.organisation.update({
      where: { id },
      data: { status: 'deleted', deletedAt: at, dbName: null, name: '(deleted organisation)' },
    });
  }

  /** Organisations whose database is in service (for job sweeps and migrations). */
  listActive(): Promise<Organisation[]> {
    return this.db.organisation.findMany({ where: { status: 'active' }, orderBy: { id: 'asc' } });
  }
}
