import { spawnSync } from 'node:child_process';
import pg from 'pg';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { databaseUrlFor, quoteDbName, runDatabaseDdl } from '../../src/database/ddl.js';
import { prismaPaths } from '../../src/database/migrations/migration-files.js';
import { MigrationPolicyError, PrismaMigrator, runPrismaCli } from '../../src/database/migrations/prisma-migrator.js';
import { TenantDatabaseManager } from '../../src/database/tenant-databases.js';
import { resetDatabases, startTestRuntime, type TestRuntime } from '../helpers/harness.js';

let rt: TestRuntime;
const tenantMigrator = new PrismaMigrator('tenant');
const controlMigrator = new PrismaMigrator('control');

beforeAll(async () => {
  rt = await startTestRuntime();
  await resetDatabases(rt);
});

afterAll(async () => {
  await rt.close();
});

/** Creates an empty scratch database (name carries the test prefix, so resets clean it up). */
async function scratch(name: string): Promise<string> {
  const dbName = `${rt.config.db.tenantPrefix}test_${name}`;
  await runDatabaseDdl(rt.config.db.controlUrl, [`DROP DATABASE IF EXISTS ${quoteDbName(dbName)} WITH (FORCE)`, `CREATE DATABASE ${quoteDbName(dbName)}`]);
  return databaseUrlFor(rt.config.db.controlUrl, dbName);
}

async function query<T extends pg.QueryResultRow>(url: string, text: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query<T>(text, params)).rows;
  } finally {
    await c.end();
  }
}

const publicTables = async (url: string) =>
  (await query<{ table_name: string }>(url, "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1")).map(
    (t) => t.table_name,
  );

describe('migrations (Prisma Migrate behind the policy wrapper)', () => {
  it('applies, fully undoes and re-applies every tenant migration', async () => {
    const url = await scratch('roundtrip');
    expect(await tenantMigrator.deploy(url)).toEqual(tenantMigrator.names);
    expect((await tenantMigrator.status(url)).pending).toEqual([]);
    expect(await publicTables(url)).toEqual(expect.arrayContaining(['org_identity', 'audit_log', 'outbox_events', 'processed_events', 'idempotency_keys']));

    await tenantMigrator.down(url, tenantMigrator.names.length);
    expect(await publicTables(url)).toEqual(['_prisma_migrations']);
    expect((await tenantMigrator.status(url)).applied).toEqual([]);

    await tenantMigrator.deploy(url);
    expect((await tenantMigrator.status(url)).applied).toEqual(tenantMigrator.names);
  });

  it('applies and undoes the control migrations', async () => {
    const url = await scratch('control_roundtrip');
    await controlMigrator.deploy(url);
    await controlMigrator.down(url, controlMigrator.names.length);
    expect(await publicTables(url)).toEqual(['_prisma_migrations']);
    await controlMigrator.deploy(url);
    expect((await controlMigrator.status(url)).pending).toEqual([]);
  });

  it('refuses to run when an applied migration was edited afterwards', async () => {
    const url = await scratch('edited');
    await tenantMigrator.deploy(url);
    await query(url, "UPDATE _prisma_migrations SET checksum = 'tampered'");
    await expect(tenantMigrator.deploy(url)).rejects.toThrow(MigrationPolicyError);
    await expect(tenantMigrator.deploy(url)).rejects.toThrow(/edited after being applied/);
    await expect(tenantMigrator.down(url, 1)).rejects.toThrow(/Refusing to undo/);
  });

  it('refuses to run against a database that is ahead of the code', async () => {
    const url = await scratch('ahead');
    await tenantMigrator.deploy(url);
    await query(
      url,
      "INSERT INTO _prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count) VALUES ('future', 'x', now(), '29990101000000_future', 1)",
    );
    await expect(tenantMigrator.deploy(url)).rejects.toThrow(/does not know/);
  });

  it('a failed migration blocks deploys until it is resolved, then deploys again', async () => {
    const url = await scratch('failed');
    const first = tenantMigrator.names[0] ?? '';
    // What Prisma records when a migration fails: a row without finished_at. Our migrations run in
    // one transaction, so a failure leaves nothing applied and the database is empty.
    await query(
      url,
      `CREATE TABLE _prisma_migrations (id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL, finished_at timestamptz,
        migration_name varchar(255) NOT NULL, logs text, rolled_back_at timestamptz, started_at timestamptz NOT NULL DEFAULT now(),
        applied_steps_count integer NOT NULL DEFAULT 0)`,
    );
    await query(url, "INSERT INTO _prisma_migrations (id, checksum, migration_name, logs) VALUES ('f1', $1, $2, 'boom')", [
      tenantMigrator.files[0]?.checksum,
      first,
    ]);
    expect((await tenantMigrator.status(url)).failed).toEqual([first]);
    await expect(tenantMigrator.deploy(url)).rejects.toThrow(/failed earlier/);

    await tenantMigrator.resolveFailed(url, first);
    expect((await tenantMigrator.status(url)).failed).toEqual([]);
    await tenantMigrator.deploy(url);
    expect((await tenantMigrator.status(url)).applied).toEqual(tenantMigrator.names);
  });

  it('in production, stops before changing anything until the owner approves (--approve)', async () => {
    const url = await scratch('prod_gate');
    const env = {
      PATH: process.env.PATH ?? '',
      SystemRoot: process.env.SystemRoot ?? '',
      NODE_ENV: 'production',
      DATABASE_URL: url,
      APP_BASE_URL: 'https://books.example.test',
      TRUST_PROXY: '1',
      HOST: '0.0.0.0',
      AUTH_MODE: 'sso',
      SUITE_ISSUER: 'https://suite.example.test',
      SUITE_SSO_AUTHORIZE_URL: 'https://suite.example.test/a',
      SUITE_PLATFORM_URL: 'https://suite.example.test',
      SUITE_NO_ACCESS_URL: 'https://suite.example.test/n',
      SUITE_LOGOUT_URL: 'https://suite.example.test/l',
      SUITE_APP_SECRET: 'p'.repeat(40),
      DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY ?? '',
      REDIS_URL: process.env.REDIS_URL ?? '',
    };
    const run = (...args: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', 'src/database/migrations/cli.ts', ...args], { env, encoding: 'utf8', timeout: 120_000 });

    const blocked = run('up', '--target', 'control');
    expect(blocked.stderr).toContain('requires owner approval');
    expect(blocked.status).toBe(3);
    expect((await controlMigrator.status(url)).applied).toEqual([]);

    const approved = run('up', '--target', 'control', '--approve');
    expect(approved.status, approved.stderr).toBe(0);
    expect((await controlMigrator.status(url)).pending).toEqual([]);
  });
});

describe('database guarantees', () => {
  it('an organisation database at an unexpected schema version is not served', async () => {
    // Scratch database "<prefix>test_version_1" is what a manager with prefix "<prefix>test_version_" derives for id 1.
    const url = await scratch('version_1');
    await tenantMigrator.deploy(url);
    const manager = new TenantDatabaseManager(
      {
        baseUrl: rt.config.db.controlUrl,
        prefix: `${rt.config.db.tenantPrefix}test_version_`,
        poolSize: 1,
        maxActive: 1,
        idleMs: 60_000,
        statementTimeoutMs: 5000,
        slowQueryMs: 500,
        expectedMigrations: [...tenantMigrator.names, '29990101000000_not_yet_applied'],
      },
      pino({ level: 'silent' }),
    );
    try {
      await expect(manager.get(1)).rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
      expect(manager.activeCount).toBe(0);
    } finally {
      await manager.closeAll();
    }
  });

  it('the organisation audit log is append-only, and the identity row is immutable', async () => {
    const url = await scratch('append_only');
    await tenantMigrator.deploy(url);
    await query(url, "INSERT INTO org_identity (organisation_id, platform_org_id) VALUES (1, 'scratch')");
    await query(
      url,
      "INSERT INTO audit_log (id, organisation_id, actor_type, action, entity_type) VALUES (gen_random_uuid(), 1, 'system', 'created', 'thing')",
    );
    await expect(query(url, "UPDATE audit_log SET action = 'edited'")).rejects.toMatchObject({ code: 'CB001' });
    await expect(query(url, 'DELETE FROM audit_log')).rejects.toMatchObject({ code: 'CB001' });
    await expect(query(url, 'TRUNCATE audit_log')).rejects.toMatchObject({ code: 'CB001' });
    await expect(query(url, "UPDATE org_identity SET platform_org_id = 'other'")).rejects.toMatchObject({ code: 'CB001' });
    await expect(query(url, "INSERT INTO org_identity (organisation_id, platform_org_id) VALUES (2, 'second')")).rejects.toMatchObject({
      code: '23505',
    });
  });
});

describe('schema drift', () => {
  for (const target of ['control', 'tenant'] as const) {
    it(`${target}: the migrated database matches schema.prisma exactly`, async () => {
      const url = target === 'control' ? rt.config.db.controlUrl : await scratch('drift');
      if (target === 'tenant') await tenantMigrator.deploy(url);
      const p = prismaPaths(target);
      const diff = await runPrismaCli(['migrate', 'diff', '--from-config-datasource', '--to-schema', p.schema, '--exit-code', '--config', p.config], {
        DATABASE_URL: url,
        TENANT_DATABASE_URL: url,
      });
      expect(diff.code, diff.output).toBe(0);
    });
  }
});
