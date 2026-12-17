import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { withConnection } from '../ddl.js';
import { loadMigrationFiles, prismaPaths, type MigrationFile, type MigrationTarget } from './migration-files.js';
import { compareMigrations, readAppliedMigrations, type MigrationReport } from './migration-state.js';
import { policyProblems } from './sql-guard.js';

export class MigrationPolicyError extends Error {
  constructor(readonly problems: string[]) {
    super(`Migration policy violation:\n - ${problems.join('\n - ')}`);
    this.name = 'MigrationPolicyError';
  }
}

export class MigrationStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MigrationStateError';
  }
}

/** Environment variable each prisma.config.ts reads the target database from. */
const URL_VARIABLE: Record<MigrationTarget, string> = { control: 'DATABASE_URL', tenant: 'TENANT_DATABASE_URL' };

const prismaCliPath = createRequire(import.meta.url).resolve('prisma/build/index.js');

/** Masks credentials in CLI output before it is logged or shown. */
export function redactUrls(text: string): string {
  return text.replace(/(postgres(?:ql)?|rediss?):\/\/[^@\s/]+@/gi, '$1://***@');
}

export interface CliResult {
  code: number;
  output: string;
}

/**
 * Runs the Prisma CLI (asynchronously, so a server provisioning an
 * organisation does not block its event loop). Telemetry and update checks are
 * disabled: the CLI must not call out to third-party services.
 */
export async function runPrismaCli(args: string[], env: Record<string, string>, timeoutMs = 5 * 60_000): Promise<CliResult> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [prismaCliPath, ...args],
      {
        env: { ...process.env, ...env, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1', NO_COLOR: '1' },
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : 1) : 0;
        resolve({ code, output: redactUrls(`${stdout}\n${stderr}`.trim()) });
      },
    );
  });
}

/**
 * Prisma Migrate with the company's safety rules around it. `prisma migrate
 * deploy` applies migrations (Prisma records them in `_prisma_migrations` and
 * holds its own advisory lock); this class decides whether it may run.
 */
export class PrismaMigrator {
  readonly files: MigrationFile[];

  constructor(readonly target: MigrationTarget) {
    this.files = loadMigrationFiles(target);
  }

  get names(): string[] {
    return this.files.map((f) => f.name);
  }

  async status(url: string): Promise<MigrationReport> {
    return compareMigrations(this.files, await readAppliedMigrations(url));
  }

  /** Problems that must stop a deploy before anything runs. */
  blockingProblems(report: MigrationReport): string[] {
    const problems: string[] = [];
    for (const name of report.failed) {
      problems.push(
        `${name} failed earlier. It ran in a transaction, so nothing of it was applied: fix it, then run ` +
          `"npm run migrate -- resolve-failed ${name} --target ${this.target}" before deploying again.`,
      );
    }
    for (const name of report.modified) problems.push(`${name} was edited after being applied. Restore the file; never edit an applied migration.`);
    for (const name of report.unknown) problems.push(`The database has migration ${name}, which this code does not know (database is ahead of the code).`);
    for (const file of report.pending) problems.push(...policyProblems(file));
    return problems;
  }

  /** Applies pending migrations to one database. Returns the names applied. */
  async deploy(url: string): Promise<string[]> {
    const before = await this.status(url);
    const problems = this.blockingProblems(before);
    if (problems.length > 0) throw new MigrationPolicyError(problems);
    if (before.pending.length === 0) return [];

    const result = await runPrismaCli(['migrate', 'deploy', '--config', prismaPaths(this.target).config], {
      [URL_VARIABLE[this.target]]: url,
    });
    const after = await this.status(url);
    if (result.code !== 0 || after.pending.length > 0 || after.failed.length > 0) {
      throw new MigrationStateError(`prisma migrate deploy failed for ${this.target} (exit ${String(result.code)}):\n${result.output}`);
    }
    return before.pending.map((f) => f.name);
  }

  /**
   * Undoes the last `steps` applied migrations, newest first. Each undo runs
   * its down.sql and removes Prisma's record in ONE transaction.
   */
  async down(url: string, steps: number): Promise<string[]> {
    const report = await this.status(url);
    if (report.failed.length > 0 || report.modified.length > 0 || report.unknown.length > 0) {
      throw new MigrationStateError(`Refusing to undo: ${this.blockingProblems({ ...report, pending: [] }).join(' ')}`);
    }
    const toUndo = report.applied.slice(-steps).reverse();
    const undone: string[] = [];
    for (const name of toUndo) {
      const file = this.files.find((f) => f.name === name);
      if (!file?.down) throw new MigrationStateError(`${name} has no down.sql; it cannot be undone automatically.`);
      const downSql = file.down;
      await withConnection(url, async (client) => {
        await client.query('BEGIN');
        try {
          await client.query(downSql);
          await client.query('DELETE FROM _prisma_migrations WHERE migration_name = $1 AND rolled_back_at IS NULL', [name]);
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw err;
        }
      });
      undone.push(name);
    }
    return undone;
  }

  /** Marks a failed (and, being transactional, fully rolled back) migration as rolled back. */
  async resolveFailed(url: string, name: string): Promise<void> {
    const report = await this.status(url);
    if (!report.failed.includes(name)) throw new MigrationStateError(`${name} is not a failed migration in this database.`);
    const file = this.files.find((f) => f.name === name);
    if (file?.noTransaction) {
      throw new MigrationStateError(`${name} is non-transactional and may be partly applied: repair it by hand, then use prisma migrate resolve.`);
    }
    const result = await runPrismaCli(['migrate', 'resolve', '--rolled-back', name, '--config', prismaPaths(this.target).config], {
      [URL_VARIABLE[this.target]]: url,
    });
    if (result.code !== 0) throw new MigrationStateError(`prisma migrate resolve failed:\n${result.output}`);
  }
}
