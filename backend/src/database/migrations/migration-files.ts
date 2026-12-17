import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Migrations are Prisma Migrate folders:
 *   prisma/<target>/migrations/<YYYYMMDDHHMMSS>_<name>/migration.sql  (applied by `prisma migrate deploy`)
 *   prisma/<target>/migrations/<YYYYMMDDHHMMSS>_<name>/down.sql       (our undo file; Prisma ignores it)
 *
 * Directives (SQL comments at the start of a line in migration.sql):
 *   -- migrate:no-transaction                        statements that cannot run in a transaction
 *   -- migrate:destructive-approved-by: <who, when>  owner approval for a non-additive change
 */

export type MigrationTarget = 'control' | 'tenant';

export interface MigrationFile {
  /** Folder name, which is also Prisma's migration_name. */
  name: string;
  dir: string;
  sql: string;
  /** SHA-256 of migration.sql exactly as Prisma computes it (raw bytes). */
  checksum: string;
  down: string | null;
  noTransaction: boolean;
  destructiveApproval: string | null;
}

export const MIGRATION_NAME_RE = /^\d{14}_[a-z0-9_]{1,60}$/;

/** backend/ — same depth from src/database/migrations and dist/database/migrations. */
export function backendRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
}

export function prismaPaths(target: MigrationTarget): { dir: string; config: string; schema: string; migrations: string } {
  const dir = path.join(backendRoot(), 'prisma', target);
  return {
    dir,
    config: path.join(dir, 'prisma.config.ts'),
    schema: path.join(dir, target === 'tenant' ? 'schema' : 'schema.prisma'),
    migrations: path.join(dir, 'migrations'),
  };
}

export function loadMigrationFiles(target: MigrationTarget): MigrationFile[] {
  const root = prismaPaths(target).migrations;
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()
    .map((name) => {
      const dir = path.join(root, name);
      if (!MIGRATION_NAME_RE.test(name)) throw new Error(`Unexpected migration folder name: ${target}/${name}`);
      const file = path.join(dir, 'migration.sql');
      if (!existsSync(file)) throw new Error(`Migration ${target}/${name} has no migration.sql`);
      const bytes = readFileSync(file);
      const sql = bytes.toString('utf8');
      const downFile = path.join(dir, 'down.sql');
      return {
        name,
        dir,
        sql,
        checksum: createHash('sha256').update(bytes).digest('hex'),
        down: existsSync(downFile) ? readFileSync(downFile, 'utf8') : null,
        noTransaction: /^--\s*migrate:no-transaction\b/m.test(sql),
        destructiveApproval: /^--\s*migrate:destructive-approved-by:\s*(.+)$/m.exec(sql)?.[1]?.trim() ?? null,
      };
    });
}
