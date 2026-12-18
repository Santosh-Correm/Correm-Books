import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { test as setup } from '@playwright/test';
import { AUTH_STATES, authFile, signIn } from './support';

/**
 * Signs in once per test user (test organisations 9001 / 9002 only) and stores the browser state.
 * A stored state is reused while the backend still accepts its session (idle timeout 30 minutes).
 */
setup('signed-in browser states for the test users', async ({ browser }) => {
  setup.setTimeout(5 * 60_000);
  mkdirSync('e2e/.auth', { recursive: true });
  for (const [user, org] of AUTH_STATES) {
    const file = authFile(user, org);
    if (existsSync(file)) {
      const ctx = await browser.newContext({ storageState: file });
      const res = await (await ctx.newPage()).goto('/api/v1/me');
      const valid = res?.status() === 200;
      await ctx.close();
      if (valid) continue;
    }
    const ctx = await browser.newContext();
    await signIn(await ctx.newPage(), '/dashboard', user, org);
    const tmp = `${file}.${String(process.pid)}.tmp`;
    await ctx.storageState({ path: tmp });
    renameSync(tmp, file);
    await ctx.close();
  }
});
