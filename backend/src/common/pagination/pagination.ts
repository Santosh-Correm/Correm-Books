import { z } from '../../openapi/zod.js';

export const PageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1).openapi({ description: 'Page number, from 1' }),
  pageSize: z.coerce.number().int().min(1).max(200).default(50).openapi({ description: 'Items per page (max 200)' }),
});

export type PageQuery = z.output<typeof PageQuerySchema>;

export const PageMetaSchema = z
  .object({ page: z.number(), pageSize: z.number(), total: z.number(), totalPages: z.number() })
  .openapi('PageMeta');

export function pageMeta(q: PageQuery, total: number) {
  return { page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) };
}

export const offsetOf = (q: PageQuery) => (q.page - 1) * q.pageSize;
