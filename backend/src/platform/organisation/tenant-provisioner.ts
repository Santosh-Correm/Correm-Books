import { AppError, organisationDeleted } from '../../common/errors/app-error.js';
import type { Logger } from '../../common/logging/logger.js';
import { quoteDbName, runDatabaseDdl, withConnection } from '../../database/ddl.js';
import type { PrismaMigrator } from '../../database/migrations/prisma-migrator.js';
import type { ControlClient, TenantClient } from '../../database/prisma-client.js';
import type { TenantDatabaseManager } from '../../database/tenant-databases.js';
import type { Organisation } from '../../generated/control/client.js';
import type { OrganisationRepository } from './organisation.repository.js';

export const PLATFORM_ORG_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface ProvisionerOptions {
  /** Control database URL (CREATE/DROP DATABASE run there). */
  adminUrl: string;
  isProduction: boolean;
  /** Company organisations that must never be used for testing (suite rule: org 15 and org 2). */
  protectedOrgIds: string[];
  /**
   * Seeds a new organisation's defaults (settings, chart of accounts, tax
   * rates, number series). Runs once, before the organisation is activated;
   * it must be idempotent because a failed provisioning is retried.
   */
  initialise?: (db: TenantClient, org: { id: number; name: string }) => Promise<void>;
}

/**
 * Creates and migrates the database for an organisation the first time one of
 * its users signs in. The whole operation is serialised per organisation with
 * a PostgreSQL advisory lock and every step is idempotent, so concurrent first
 * sign-ins or a crash half-way are safe to retry.
 */
export class TenantProvisioner {
  constructor(
    private readonly control: ControlClient,
    private readonly organisations: OrganisationRepository,
    private readonly tenants: TenantDatabaseManager,
    private readonly migrator: PrismaMigrator,
    private readonly options: ProvisionerOptions,
    private readonly logger: Logger,
  ) {}

  async ensure(platformOrgId: string, name: string): Promise<Organisation> {
    if (!PLATFORM_ORG_ID_RE.test(platformOrgId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid organisation id.');
    if (!this.options.isProduction && this.options.protectedOrgIds.includes(platformOrgId)) {
      throw new AppError(403, 'FORBIDDEN', 'Company organisations must not be used outside production. Use a dedicated test organisation.');
    }

    const existing = await this.organisations.findByPlatformId(platformOrgId);
    if (existing?.status === 'active') return this.refreshName(existing, name);
    if (existing && (existing.status === 'deleted' || existing.status === 'deleting')) throw organisationDeleted();

    // A session-level advisory lock on a dedicated connection serialises
    // provisioning of this organisation across requests and processes.
    return withConnection(
      this.options.adminUrl,
      async (lock) => {
        await lock.query('SELECT pg_advisory_lock(hashtextextended($1, 0))', [`cb:provision:${platformOrgId}`]);
        try {
          return await this.provisionLocked(platformOrgId, name);
        } finally {
          await lock.query('SELECT pg_advisory_unlock(hashtextextended($1, 0))', [`cb:provision:${platformOrgId}`]);
        }
      },
      'correm-books-provision',
    );
  }

  private async refreshName(org: Organisation, name: string): Promise<Organisation> {
    const clean = name.trim().slice(0, 300);
    if (!clean || clean === org.name) return org;
    return this.organisations.rename(org.id, clean);
  }

  private async provisionLocked(platformOrgId: string, name: string): Promise<Organisation> {
    // Re-read under the lock: another request may have finished provisioning.
    let org = await this.organisations.findByPlatformId(platformOrgId);
    if (org?.status === 'active') return org;
    if (org && org.status !== 'provisioning') throw organisationDeleted();
    org ??= await this.organisations.insertProvisioning(platformOrgId, name.trim().slice(0, 300) || platformOrgId);

    const dbName = this.tenants.dbNameFor(org.id);
    const exists = await this.control.$queryRaw<{ one: number }[]>`SELECT 1 AS one FROM pg_database WHERE datname = ${dbName}`;
    if (exists.length === 0) {
      await runDatabaseDdl(this.options.adminUrl, [`CREATE DATABASE ${quoteDbName(dbName)}`, `REVOKE ALL ON DATABASE ${quoteDbName(dbName)} FROM PUBLIC`]);
    }

    const url = this.tenants.urlFor(org.id);
    try {
      await this.migrator.deploy(url);
    } catch (err) {
      // The database is brand new and still unused (status: provisioning), so
      // it is safe to drop it; the next sign-in starts again from scratch.
      this.logger.error({ organisationId: org.id, err: { message: (err as Error).message } }, 'tenant migration failed during provisioning');
      await runDatabaseDdl(this.options.adminUrl, [`DROP DATABASE IF EXISTS ${quoteDbName(dbName)} WITH (FORCE)`]).catch(() => undefined);
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Your organisation could not be set up just now. Please retry shortly.');
    }
    await this.pinIdentity(url, org.id, platformOrgId);
    if (this.options.initialise) {
      try {
        await this.options.initialise(await this.tenants.get(org.id), { id: org.id, name: org.name });
      } catch (err) {
        // Left in "provisioning": the next sign-in retries (seeding is idempotent).
        this.logger.error({ organisationId: org.id, err: { message: (err as Error).message } }, 'organisation defaults could not be created');
        throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Your organisation could not be set up just now. Please retry shortly.');
      }
    }

    const active = await this.organisations.activate(org.id, dbName);
    this.logger.info({ organisationId: org.id, platformOrgId }, 'organisation database provisioned');
    return active;
  }

  /** Writes the single org_identity row, and refuses a database that belongs to another organisation. */
  private async pinIdentity(url: string, organisationId: number, platformOrgId: string): Promise<void> {
    await withConnection(
      url,
      async (client) => {
        await client.query('INSERT INTO org_identity (organisation_id, platform_org_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [organisationId, platformOrgId]);
        const { rows } = await client.query<{ organisation_id: number; platform_org_id: string }>('SELECT organisation_id, platform_org_id FROM org_identity');
        const identity = rows[0];
        if (rows.length !== 1 || identity?.organisation_id !== organisationId || identity.platform_org_id !== platformOrgId) {
          throw new Error(`Tenant database identity mismatch for organisation ${String(organisationId)}`);
        }
      },
      'correm-books-provision',
    );
  }
}
