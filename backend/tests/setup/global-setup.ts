import { existsSync } from 'node:fs';
import { databaseNameOf, databaseUrlFor, quoteDbName, runDatabaseDdl } from '../../src/database/ddl.js';
import { PrismaMigrator } from '../../src/database/migrations/prisma-migrator.js';
import { assertTestDatabase } from '../helpers/safety.js';

/**
 * Once per run: recreate the test control database from scratch and apply the
 * control migrations with `prisma migrate deploy`, exactly as a deploy would.
 * Organisation databases are created by the tests themselves (first sign-in).
 */
export default async function setup(): Promise<void> {
  process.env.NODE_ENV = 'test';
  if (existsSync('.env.test')) process.loadEnvFile('.env.test');
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set; create backend/.env.test (see .env.example)');
  assertTestDatabase(url, process.env.TENANT_DB_PREFIX ?? '');

  const dbName = databaseNameOf(url);
  const maintenanceUrl = databaseUrlFor(url, 'postgres');
  await runDatabaseDdl(maintenanceUrl, [
    `DROP DATABASE IF EXISTS ${quoteDbName(dbName)} WITH (FORCE)`,
    `CREATE DATABASE ${quoteDbName(dbName)}`,
    `REVOKE ALL ON DATABASE ${quoteDbName(dbName)} FROM PUBLIC`,
  ]);
  const shadow = process.env.SHADOW_DATABASE_URL;
  if (shadow) {
    assertTestDatabase(shadow, process.env.TENANT_DB_PREFIX ?? '');
    const shadowName = databaseNameOf(shadow);
    await runDatabaseDdl(maintenanceUrl, [`DROP DATABASE IF EXISTS ${quoteDbName(shadowName)} WITH (FORCE)`, `CREATE DATABASE ${quoteDbName(shadowName)}`]);
  }
  await new PrismaMigrator('control').deploy(url);
}
