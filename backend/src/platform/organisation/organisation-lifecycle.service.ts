import { once } from 'node:events';
import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Writable } from 'node:stream';
import type pg from 'pg';
import { notFound, organisationDeleted } from '../../common/errors/app-error.js';
import type { Logger } from '../../common/logging/logger.js';
import { quoteDbName, runDatabaseDdl, withConnection } from '../../database/ddl.js';
import type { ControlClient } from '../../database/prisma-client.js';
import type { TenantDatabaseManager } from '../../database/tenant-databases.js';
import type { Organisation } from '../../generated/control/client.js';
import type { OrganisationRepository } from './organisation.repository.js';
import { PLATFORM_ORG_ID_RE } from './tenant-provisioner.js';
import type { SecurityEventService } from '../security-events/security-events.service.js';
import type { SessionService } from '../session/session.service.js';

export const EXPORT_FORMAT = 'correm-books-organisation-export';
export const EXPORT_FORMAT_VERSION = 1;

// A type alias (not an interface) so it is assignable to the JSON column type.
export type OrganisationDataSummary = {
  tables: Record<string, number>;
  files: { count: number; bytes: number };
};

const TABLE_NAME_RE = /^[a-z_][a-z0-9_]{0,62}$/;
const ident = (name: string) => {
  if (!TABLE_NAME_RE.test(name)) throw new Error(`unexpected table name ${name}`);
  return `"${name}"`;
};

/** Business tables of an organisation database (Prisma's migration bookkeeping excluded). */
async function listTables(client: pg.Client): Promise<string[]> {
  const { rows } = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'
      ORDER BY table_name`,
  );
  return rows.map((r) => r.table_name);
}

/**
 * Organisation summary / export / delete for the platform (suite rule:
 * "after delete, that organisation gets 410 and its data is gone").
 * Deleting drops the organisation's database and its file folder — with one
 * database per organisation nothing else can be affected.
 */
export class OrganisationLifecycleService {
  constructor(
    private readonly control: ControlClient,
    private readonly organisations: OrganisationRepository,
    private readonly tenants: TenantDatabaseManager,
    private readonly sessions: SessionService,
    private readonly events: SecurityEventService,
    private readonly opts: { adminUrl: string; dataDir: string; appId: string; appVersion: string; tenantSchemaVersion: string },
    private readonly logger: Logger,
  ) {}

  /** Live organisation by platform id: 404 if unknown, 410 if deleted. */
  async findLive(platformOrgId: string): Promise<Organisation> {
    if (!PLATFORM_ORG_ID_RE.test(platformOrgId)) throw notFound('Organisation');
    const org = await this.organisations.findByPlatformId(platformOrgId);
    if (!org) throw notFound('Organisation');
    if (org.status === 'deleted') throw organisationDeleted();
    return org;
  }

  filesDir(org: Organisation): string {
    const root = path.resolve(this.opts.dataDir, 'orgs');
    const dir = path.resolve(root, String(org.id));
    if (path.dirname(dir) !== root) throw new Error('organisation files path escaped the data directory');
    return dir;
  }

  private async fileStats(dir: string): Promise<{ count: number; bytes: number }> {
    let entries: string[];
    try {
      entries = await readdir(dir, { recursive: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { count: 0, bytes: 0 };
      throw err;
    }
    let count = 0;
    let bytes = 0;
    for (const rel of entries) {
      const s = await stat(path.join(dir, rel));
      if (s.isFile()) {
        count += 1;
        bytes += s.size;
      }
    }
    return { count, bytes };
  }

  async summary(org: Organisation): Promise<OrganisationDataSummary> {
    const tables: Record<string, number> = {};
    if (org.status === 'active') {
      await withConnection(this.tenants.urlFor(org.id), async (client) => {
        for (const t of await listTables(client)) {
          const { rows } = await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${ident(t)}`);
          tables[t] = Number(rows[0]?.n ?? 0);
        }
      });
    }
    return { tables, files: await this.fileStats(this.filesDir(org)) };
  }

  /**
   * Streams the organisation's data as NDJSON from one consistent snapshot:
   *   {"type":"manifest",...} then {"type":"row","table":...,"data":{...}} lines,
   *   then {"type":"end","rowCounts":{...}}.
   * Rows are emitted as PostgreSQL renders them (row_to_json), so NUMERIC
   * amounts keep their exact value. A stream without the "end" line is incomplete.
   */
  async exportTo(org: Organisation, out: Writable): Promise<void> {
    const write = async (obj: string) => {
      if (!out.write(`${obj}\n`)) await once(out, 'drain');
    };
    const rowCounts: Record<string, number> = {};
    await withConnection(this.tenants.urlFor(org.id), async (client) => {
      try {
        await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const tables = await listTables(client);
        const files = await this.fileStats(this.filesDir(org));
        await write(
          JSON.stringify({
            type: 'manifest',
            format: EXPORT_FORMAT,
            formatVersion: EXPORT_FORMAT_VERSION,
            app: this.opts.appId,
            appVersion: this.opts.appVersion,
            schemaVersion: this.opts.tenantSchemaVersion,
            organisation: { platformOrgId: org.platformOrgId, name: org.name, createdAt: org.createdAt },
            exportedAt: new Date().toISOString(),
            tables,
            files,
          }),
        );
        for (const table of tables) {
          rowCounts[table] = 0;
          await client.query(`DECLARE export_cursor NO SCROLL CURSOR FOR SELECT row_to_json(t)::text AS r FROM ${ident(table)} t`);
          for (;;) {
            const { rows } = await client.query<{ r: string }>('FETCH 500 FROM export_cursor');
            if (rows.length === 0) break;
            for (const { r } of rows) await write(`{"type":"row","table":${JSON.stringify(table)},"data":${r}}`);
            rowCounts[table] += rows.length;
          }
          await client.query('CLOSE export_cursor');
        }
        await client.query('COMMIT');
        await write(JSON.stringify({ type: 'end', rowCounts }));
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      }
    }, 'correm-books-export');
    await this.events.record({ type: 'organisation.exported', organisationId: org.id, details: { rowCounts } });
  }

  async delete(platformOrgId: string, requestedBy: string): Promise<{ platformOrgId: string; summary: OrganisationDataSummary | null }> {
    const org = await this.findLive(platformOrgId);
    let summary: OrganisationDataSummary | null = null;
    try {
      summary = await this.summary(org);
    } catch (err) {
      this.logger.warn({ organisationId: org.id, err: { message: (err as Error).message } }, 'could not summarise before delete');
    }
    const record = await this.control.organisationDeletion.create({
      data: { organisationId: org.id, platformOrgId: org.platformOrgId, requestedBy, ...(summary ? { summary } : {}) },
    });

    await this.organisations.setStatus(org.id, 'deleting');
    await this.sessions.revokeAllForOrganisation(org.id, 'organisation_deleted');
    await this.control.membership.deleteMany({ where: { organisationId: org.id } });
    await this.tenants.close(org.id);
    await runDatabaseDdl(this.opts.adminUrl, [`DROP DATABASE IF EXISTS ${quoteDbName(this.tenants.dbNameFor(org.id))} WITH (FORCE)`]);
    await rm(this.filesDir(org), { recursive: true, force: true });
    // Queued jobs carry the organisation id and re-check it before running:
    // jobs for a deleted organisation are dropped by the worker (jobs/job-guard.ts).

    const now = new Date();
    await this.organisations.markDeleted(org.id, now);
    await this.control.organisationDeletion.update({ where: { id: record.id }, data: { completedAt: now } });
    await this.events.record({
      type: 'organisation.deleted',
      severity: 'critical',
      organisationId: org.id,
      details: { platformOrgId: org.platformOrgId, requestedBy },
    });
    this.logger.warn({ organisationId: org.id, platformOrgId: org.platformOrgId }, 'organisation data deleted');
    return { platformOrgId: org.platformOrgId, summary };
  }
}
