import type { MigrationFile } from './migration-files.js';

/** Removes comments, quoted literals and dollar-quoted bodies so keyword scans only see executable SQL. */
export function stripNonCode(sql: string): string {
  return sql
    .replace(/\$([A-Za-z_]*)\$[\s\S]*?\$\1\$/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

const DESTRUCTIVE_PATTERNS: [RegExp, string][] = [
  [
    /\bDROP\s+(TABLE|COLUMN|SCHEMA|DATABASE|VIEW|MATERIALIZED\s+VIEW|INDEX|TYPE|FUNCTION|TRIGGER|CONSTRAINT|SEQUENCE|EXTENSION|POLICY)\b/i,
    'DROP',
  ],
  [/\bALTER\s+TABLE\s+[^;]*\bDROP\b/i, 'ALTER TABLE … DROP'],
  // Statement start only: "CREATE TRIGGER … BEFORE TRUNCATE ON t" is not a truncate.
  [/(?:^|;)\s*TRUNCATE\b/i, 'TRUNCATE'],
  [/\bDELETE\s+FROM\b/i, 'DELETE FROM'],
  [/\bUPDATE\s+[A-Za-z_][\w."]*\s+SET\b/i, 'UPDATE … SET (data change)'],
  [/\bALTER\s+COLUMN\s+[^;]*\b(SET\s+DATA\s+)?TYPE\b/i, 'ALTER COLUMN … TYPE'],
  [/\bRENAME\b/i, 'RENAME'],
];

export function findDestructiveStatements(sql: string): string[] {
  const code = stripNonCode(sql);
  return DESTRUCTIVE_PATTERNS.filter(([re]) => re.test(code)).map(([, label]) => label);
}

/** True when the executable SQL starts with BEGIN; and ends with COMMIT; */
export function isWrappedInTransaction(sql: string): boolean {
  const code = stripNonCode(sql).trim();
  return /^BEGIN\s*;/i.test(code) && /\bCOMMIT\s*;\s*$/i.test(code);
}

/**
 * Company migration policy, checked before anything is applied:
 *  - additive only, unless the owner approved the change in the file;
 *  - every migration has an undo (down.sql);
 *  - every migration runs in one transaction (Prisma does not add one, and a
 *    half-applied migration blocks all later deploys).
 */
export function policyProblems(file: MigrationFile): string[] {
  const problems: string[] = [];
  const destructive = findDestructiveStatements(file.sql);
  if (destructive.length > 0 && !file.destructiveApproval) {
    problems.push(
      `${file.name} is not additive (${destructive.join(', ')}). Only additive changes are allowed unless the owner approves: ` +
        'add "-- migrate:destructive-approved-by: <name, date>".',
    );
  }
  if (file.down === null) problems.push(`${file.name} has no down.sql undo file.`);
  if (!file.noTransaction && !isWrappedInTransaction(file.sql)) {
    problems.push(`${file.name} must start with BEGIN; and end with COMMIT; (or declare "-- migrate:no-transaction").`);
  }
  return problems;
}
