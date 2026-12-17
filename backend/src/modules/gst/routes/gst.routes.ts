import type { ApiRouter } from '../../../common/http/endpoint.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { GstController } from '../controllers/gst.controller.js';
import { GstinCheckDto, StateDto, TaxRateDto } from '../dto/gst.dto.js';
import { GstinCheckBody, TaxRateCreateBody, TaxRateListQuery, TaxRateUpdateBody } from '../validators/gst.schema.js';

const tags = ['GST'];

/** Module 8 routes (mounted under /api/v1). */
export function registerGstRoutes(api: ApiRouter, c: GstController, events: SecurityEventService): void {
  api.endpoint({
    method: 'get', path: '/tax-rates', summary: 'Tax rates', tags, auth: 'session',
    query: TaxRateListQuery, middleware: [requirePermission(events, 'gst', 'view')],
    success: { status: 200, description: 'Tax rates', schema: z.array(TaxRateDto) },
    errors: [400, 401, 403], handler: (req, { query }) => c.listRates(req, query.active),
  });
  api.endpoint({
    method: 'post', path: '/tax-rates', summary: 'Add a tax rate', tags, auth: 'session',
    body: TaxRateCreateBody, middleware: [requirePermission(events, 'gst', 'create')],
    success: { status: 201, description: 'Created', schema: TaxRateDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createRate(req, body),
  });
  api.endpoint({
    method: 'put', path: '/tax-rates/:id', summary: 'Rename, (de)activate or correct an unused tax rate', tags, auth: 'session',
    params: IdParam, body: TaxRateUpdateBody, middleware: [requirePermission(events, 'gst', 'edit')],
    success: { status: 200, description: 'Updated', schema: TaxRateDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateRate(req, params.id, body),
  });
  api.endpoint({
    method: 'get', path: '/gst/states', summary: 'GST state codes (place of supply)', tags, auth: 'session',
    success: { status: 200, description: 'States', schema: z.array(StateDto) },
    errors: [401], handler: () => c.states(),
  });
  api.endpoint({
    method: 'post', path: '/gst/gstin-check', summary: 'Check a GSTIN offline (format, state, PAN, check character)', tags, auth: 'session',
    description: 'Structural validation only. It does not contact the GST Network and never reports a taxpayer as verified.',
    body: GstinCheckBody,
    success: { status: 200, description: 'Result', schema: GstinCheckDto },
    errors: [400, 401], handler: (_req, { body }) => c.checkGstin(body.gstin),
  });
}
