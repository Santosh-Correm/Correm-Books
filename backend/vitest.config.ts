import { defineConfig } from 'vitest/config';

const shared = { environment: 'node' as const, setupFiles: ['tests/setup/load-test-env.ts'], restoreMocks: true };

export default defineConfig({
  test: {
    projects: [
      {
        // Pure logic: no database, runs in parallel, never touches shared state.
        test: { ...shared, name: 'unit', include: ['tests/unit/**/*.test.ts', 'src/**/*.test.ts'] },
      },
      {
        // Integration, cross-module, security and concurrency tests share one
        // PostgreSQL cluster and create/drop organisation databases: one file at
        // a time, against a control database recreated by the global setup.
        test: {
          ...shared,
          name: 'integration',
          include: ['tests/integration/**/*.test.ts', 'tests/cross-module/**/*.test.ts', 'tests/security/**/*.test.ts'],
          globalSetup: ['tests/setup/global-setup.ts'],
          fileParallelism: false,
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
