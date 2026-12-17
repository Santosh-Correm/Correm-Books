import type { ApiRouter } from '../../common/http/endpoint.js';
import { z } from '../../openapi/zod.js';
import type { OrganisationLifecycleService } from './organisation-lifecycle.service.js';

const OrgParams = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).openapi({ description: 'Platform organisation id' }) });

const SummarySchema = z
  .object({
    organisation: z.object({
      id: z.string(),
      name: z.string(),
      status: z.string(),
      createdAt: z.string(),
      provisionedAt: z.string().nullable(),
    }),
    data: z.object({
      tables: z.record(z.string(), z.number()),
      files: z.object({ count: z.number(), bytes: z.number() }),
    }),
  })
  .openapi('OrganisationSummary');

/** Signed, platform-facing organisation lifecycle routes (mounted under /api/public/suite). */
export function registerSuiteLifecycleRoutes(api: ApiRouter, deps: { lifecycle: OrganisationLifecycleService }): void {
  api.endpoint({
    method: 'get',
    path: '/orgs/:id/summary',
    summary: 'Organisation data summary',
    description: 'Row counts per table and stored file totals for one organisation.',
    tags: ['Suite lifecycle'],
    auth: 'suite-signature',
    params: OrgParams,
    success: { status: 200, description: 'Summary', schema: SummarySchema },
    errors: [401, 404, 410, 429],
    handler: async (_req, { params }) => {
      const org = await deps.lifecycle.findLive(params.id);
      const data = await deps.lifecycle.summary(org);
      return {
        data: {
          organisation: {
            id: org.platformOrgId,
            name: org.name,
            status: org.status,
            createdAt: org.createdAt.toISOString(),
            provisionedAt: org.provisionedAt?.toISOString() ?? null,
          },
          data,
        },
      };
    },
  });

  api.endpoint({
    method: 'get',
    path: '/orgs/:id/export',
    summary: 'Export all organisation data',
    description:
      'Streams NDJSON: a manifest line, one line per row ({"type":"row","table","data"}), then an end line with row counts. Taken from one consistent snapshot. A stream without the end line is incomplete. Format: docs/api/API_SPECIFICATION.md §6.',
    tags: ['Suite lifecycle'],
    auth: 'suite-signature',
    params: OrgParams,
    success: { status: 200, description: 'NDJSON stream', contentType: 'application/x-ndjson' },
    errors: [401, 404, 410, 429],
    handler: async (_req, { params }, res) => {
      const org = await deps.lifecycle.findLive(params.id);
      const date = new Date().toISOString().slice(0, 10);
      res.status(200);
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="correm-books-org-${org.platformOrgId}-${date}.ndjson"`);
      await deps.lifecycle.exportTo(org, res);
      res.end();
      return undefined;
    },
  });

  api.endpoint({
    method: 'delete',
    path: '/orgs/:id/delete',
    summary: 'Delete all organisation data',
    description:
      "Drops the organisation's database and files, revokes its sessions and records a deletion entry (counts only). Afterwards every request for the organisation returns 410.",
    tags: ['Suite lifecycle'],
    auth: 'suite-signature',
    params: OrgParams,
    success: {
      status: 200,
      description: 'Deleted',
      schema: z.object({ deleted: z.literal(true), organisationId: z.string(), summary: z.unknown() }),
    },
    errors: [401, 404, 410, 429],
    handler: async (req, { params }) => {
      const result = await deps.lifecycle.delete(params.id, req.get('x-suite-app') ?? 'unknown');
      return { data: { deleted: true as const, organisationId: result.platformOrgId, summary: result.summary } };
    },
  });
}
