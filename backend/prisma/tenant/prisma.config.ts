// Prisma configuration for ORGANISATION databases (one database per
// organisation, all with this schema). The target database is chosen per run
// through TENANT_DATABASE_URL; scripts/migrate.ts sets it for every
// organisation in turn, and the provisioner sets it for a new organisation.
import { defineConfig } from 'prisma/config';
import { loadLocalEnv, UNCONFIGURED_URL } from '../load-env.js';

loadLocalEnv();

export default defineConfig({
  schema: './schema',
  migrations: { path: './migrations' },
  datasource: {
    url: process.env.TENANT_DATABASE_URL ?? UNCONFIGURED_URL,
    ...(process.env.SHADOW_DATABASE_URL ? { shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL } : {}),
  },
});
