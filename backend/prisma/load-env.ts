import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

/**
 * Prisma 7 does not read .env files. For local CLI use this loads backend/.env
 * (or .env.test when NODE_ENV=test) without overriding variables that are
 * already set, so values passed by scripts/migrate.ts always win. Production
 * never reads env files: the container environment is the only source.
 */
export function loadLocalEnv(): void {
  if (process.env.NODE_ENV === 'production') return;
  const file = path.resolve(process.cwd(), process.env.NODE_ENV === 'test' ? '.env.test' : '.env');
  if (!existsSync(file)) return;
  const parsed = parseEnv(readFileSync(file, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined && value !== undefined) process.env[key] = value;
  }
}

/** Placeholder that fails loudly if a migrate command runs without a configured database. */
export const UNCONFIGURED_URL = 'postgresql://unconfigured.invalid:5432/database_url_not_set';
