import { z } from '../../openapi/zod.js';

function hasDefault(t: z.ZodType): boolean {
  if (t instanceof z.ZodDefault || t instanceof z.ZodPrefault) return true;
  if (t instanceof z.ZodOptional || t instanceof z.ZodNullable) return hasDefault(t.unwrap() as z.ZodType);
  return false;
}

/**
 * Body of a partial update: every field of the create body becomes optional,
 * plus the `version` being edited (optimistic concurrency).
 *
 * Zod 4 applies `.default()` even inside `.optional()`, so a default on an
 * update field would silently overwrite the stored value on every edit that
 * omits it. Top-level defaults are therefore refused here (at start-up);
 * defaults for new records belong in the service's create path.
 */
export function updateBodyOf<S extends Record<string, z.ZodType>>(fields: S) {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, schema] of Object.entries(fields)) {
    if (hasDefault(schema)) throw new Error(`Update field "${key}" has a default; put defaults in the create path instead.`);
    shape[key] = schema.optional();
  }
  return z.object({ version: z.number().int().min(1), ...shape } as { version: z.ZodNumber } & { [K in keyof S]: z.ZodOptional<S[K]> }).strict();
}
