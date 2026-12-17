import { withConnection } from '../ddl.js';
import type { MigrationFile } from './migration-files.js';

export interface AppliedMigration {
  name: string;
  checksum: string;
  /** false = Prisma started it but it failed (and was not marked rolled back). */
  finished: boolean;
}

/**
 * Reads Prisma's `_prisma_migrations` table directly (no lock, no CLI), for
 * health checks and for refusing to serve a database at the wrong version.
 * Rows marked rolled back are ignored. A missing table means nothing applied.
 */
export async function readAppliedMigrations(url: string): Promise<AppliedMigration[]> {
  return withConnection(
    url,
    async (client) => {
      try {
        const { rows } = await client.query<{ migration_name: string; checksum: string; finished: boolean }>(
          `SELECT migration_name, checksum, finished_at IS NOT NULL AS finished
             FROM _prisma_migrations
            WHERE rolled_back_at IS NULL
            ORDER BY migration_name`,
        );
        return rows.map((r) => ({ name: r.migration_name, checksum: r.checksum, finished: r.finished }));
      } catch (err) {
        if ((err as { code?: string }).code === '42P01') return [];
        throw err;
      }
    },
    'correm-books-migration-check',
  );
}

export interface MigrationReport {
  applied: string[];
  pending: MigrationFile[];
  /** Started but not finished: must be resolved before anything else is applied. */
  failed: string[];
  /** Applied, but the file changed afterwards. */
  modified: string[];
  /** Applied to the database but unknown to this code (database is ahead). */
  unknown: string[];
}

export function compareMigrations(files: MigrationFile[], applied: AppliedMigration[]): MigrationReport {
  const byName = new Map(files.map((f) => [f.name, f]));
  const appliedNames = new Set(applied.filter((a) => a.finished).map((a) => a.name));
  return {
    applied: applied.filter((a) => a.finished).map((a) => a.name),
    pending: files.filter((f) => !appliedNames.has(f.name) && !applied.some((a) => a.name === f.name && !a.finished)),
    failed: applied.filter((a) => !a.finished).map((a) => a.name),
    modified: applied.filter((a) => a.finished && byName.has(a.name) && byName.get(a.name)?.checksum !== a.checksum).map((a) => a.name),
    unknown: applied.filter((a) => !byName.has(a.name)).map((a) => a.name),
  };
}

export function isUpToDate(report: MigrationReport): boolean {
  return report.pending.length === 0 && report.failed.length === 0 && report.modified.length === 0 && report.unknown.length === 0;
}
