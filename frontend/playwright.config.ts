import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the real backend through the Vite dev server,
 * signed in with the development sign-in (test organisations 9001 / 9002 only).
 * Start both servers first (see docs/FRONTEND_README.md), then: npm run test:e2e
 * E2E_BASE_URL overrides the address (default http://localhost:5173).
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    channel: 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // Signs the test users in once and stores their browser state (e2e/.auth, never committed).
    { name: 'setup', testMatch: /auth\.setup\.ts/, use: { ...devices['Desktop Chrome'], channel: 'chrome' } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome', viewport: { width: 1440, height: 900 } }, testIgnore: /mobile\.spec/, dependencies: ['setup'] },
    { name: 'mobile', use: { ...devices['Pixel 7'], channel: 'chrome' }, testMatch: /mobile\.spec/, dependencies: ['setup'] },
  ],
});
