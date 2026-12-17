import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadMigrationFiles, type MigrationFile } from '../../src/database/migrations/migration-files.js';
import { compareMigrations } from '../../src/database/migrations/migration-state.js';
import { redactUrls } from '../../src/database/migrations/prisma-migrator.js';
import { findDestructiveStatements, isWrappedInTransaction, policyProblems } from '../../src/database/migrations/sql-guard.js';

const file = (over: Partial<MigrationFile>): MigrationFile => ({
  name: '20270101000000_example',
  dir: '/x',
  sql: 'BEGIN;\nCREATE TABLE t (id int);\nCOMMIT;\n',
  checksum: 'c',
  down: 'DROP TABLE t;',
  noTransaction: false,
  destructiveApproval: null,
  ...over,
});

describe('migration policy: additive only unless approved', () => {
  it.each([
    ['DROP TABLE customers;', 'DROP'],
    ['ALTER TABLE customers DROP COLUMN pan;', 'ALTER TABLE … DROP'],
    ['TRUNCATE invoices;', 'TRUNCATE'],
    ['DELETE FROM invoices;', 'DELETE FROM'],
    ['UPDATE invoices SET status = 1;', 'UPDATE … SET (data change)'],
    ['ALTER TABLE t ALTER COLUMN amount TYPE numeric(30,2);', 'ALTER COLUMN … TYPE'],
    ['ALTER TABLE t RENAME COLUMN a TO b;', 'RENAME'],
  ])('flags %s', (sql, label) => {
    expect(findDestructiveStatements(sql)).toContain(label);
  });

  it.each([
    'CREATE TABLE t (id int);',
    'ALTER TABLE t ADD COLUMN c text;',
    "CREATE INDEX i ON t (c); -- DROP TABLE t in a comment",
    "INSERT INTO t VALUES ('DROP TABLE x');",
    'CREATE TRIGGER t_no_truncate BEFORE TRUNCATE ON t FOR EACH STATEMENT EXECUTE FUNCTION f();',
    'ALTER TABLE "a" ADD CONSTRAINT "a_fkey" FOREIGN KEY ("b") REFERENCES "c"("id") ON DELETE RESTRICT ON UPDATE CASCADE;',
    'CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM x; RETURN NEW; END; $$;',
  ])('accepts additive SQL: %s', (sql) => {
    expect(findDestructiveStatements(sql)).toEqual([]);
  });

  it('refuses a destructive migration without written owner approval, accepts it with approval', () => {
    const sql = 'BEGIN;\nALTER TABLE t DROP COLUMN c;\nCOMMIT;\n';
    expect(policyProblems(file({ sql }))[0]).toMatch(/not additive/);
    expect(policyProblems(file({ sql, destructiveApproval: 'A. Owner, 2027-01-05' }))).toEqual([]);
  });

  it('requires an undo file', () => {
    expect(policyProblems(file({ down: null }))).toEqual([expect.stringMatching(/no down\.sql/)]);
  });

  it('requires every migration to run in one transaction, unless declared otherwise', () => {
    expect(isWrappedInTransaction('-- header\nBEGIN;\nCREATE TABLE t (id int);\nCOMMIT;\n')).toBe(true);
    expect(isWrappedInTransaction('CREATE TABLE t (id int);')).toBe(false);
    expect(policyProblems(file({ sql: 'CREATE TABLE t (id int);' }))).toEqual([expect.stringMatching(/BEGIN; and end with COMMIT;/)]);
    expect(policyProblems(file({ sql: 'CREATE INDEX CONCURRENTLY i ON t (c);', noTransaction: true }))).toEqual([]);
  });
});

describe('the migrations in this repository', () => {
  for (const target of ['control', 'tenant'] as const) {
    it(`${target}: every migration passes policy and the checksum matches Prisma's (SHA-256 of the file bytes)`, () => {
      const files = loadMigrationFiles(target);
      expect(files.length).toBeGreaterThan(0);
      for (const f of files) {
        expect(policyProblems(f)).toEqual([]);
        const bytes = readFileSync(path.join(f.dir, 'migration.sql'));
        expect(f.checksum).toBe(createHash('sha256').update(bytes).digest('hex'));
        expect(bytes.includes('\r\n')).toBe(false); // LF only (.gitattributes), or checksums differ per machine
      }
    });
  }
});

describe('comparing files with what a database has applied', () => {
  const files = [file({ name: '20270101000000_a', checksum: 'x' }), file({ name: '20270102000000_b', checksum: 'y' })];

  it('reports pending, modified, unknown and failed migrations', () => {
    expect(compareMigrations(files, []).pending.map((f) => f.name)).toEqual(['20270101000000_a', '20270102000000_b']);
    const r = compareMigrations(files, [
      { name: '20270101000000_a', checksum: 'edited', finished: true },
      { name: '20270102000000_b', checksum: 'y', finished: false },
      { name: '20270103000000_future', checksum: 'z', finished: true },
    ]);
    expect(r.modified).toEqual(['20270101000000_a']);
    expect(r.failed).toEqual(['20270102000000_b']);
    expect(r.unknown).toEqual(['20270103000000_future']);
    expect(r.pending).toEqual([]);
  });
});

describe('CLI output hygiene', () => {
  it('masks credentials in database and redis URLs', () => {
    expect(redactUrls('at postgresql://app:s3cret@db:5432/x and redis://:pw@cache:6379/0')).toBe(
      'at postgresql://***@db:5432/x and redis://***@cache:6379/0',
    );
  });
});
