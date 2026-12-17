/* eslint-disable no-console -- command-line tool output */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, loadDotEnvIfPresent } from '../config/env.js';
import { createRuntime } from '../runtime.js';
import { buildOpenApiDocument } from './registry.js';

/** Writes backend/docs/api/openapi.json from the live route definitions. */
async function main(): Promise<void> {
  loadDotEnvIfPresent();
  const config = loadConfig();
  const runtime = await createRuntime(config, {});
  try {
    const doc = buildOpenApiDocument(runtime.registry, config);
    const here = path.dirname(fileURLToPath(import.meta.url));
    const out = path.resolve(here, '..', '..', 'docs', 'api', 'openapi.json');
    writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
    console.log(`Wrote ${out} (${String(Object.keys(doc.paths ?? {}).length)} paths)`);
  } finally {
    await runtime.close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
