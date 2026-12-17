// Prisma configuration for the CONTROL database (organisation registry,
// identity map, sessions, replay protection, security events).
// Run from backend/:  npx prisma <command> --config prisma/control/prisma.config.ts
// Prefer `npm run migrate`, which adds the safety checks (see docs/database/MIGRATIONS.md).
import { defineConfig } from 'prisma/config';
import { loadLocalEnv, UNCONFIGURED_URL } from '../load-env.js';

loadLocalEnv();

export default defineConfig({
  schema: './schema.prisma',
  migrations: { path: './migrations' },
  datasource: {
    url: process.env.DATABASE_URL ?? UNCONFIGURED_URL,
    ...(process.env.SHADOW_DATABASE_URL ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL } : {}),
  },
});
