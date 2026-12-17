import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { VendorController } from '../controllers/vendor.controller.js';
import { VendorDto, VendorSummaryDto, StatementDto } from '../dto/vendor.dto.js';
import { VendorCreateBody, VendorListQuery, VendorUpdateBody, DuplicateCheckQuery, ImportBody, StatementQuery, StatusBody } from '../validators/vendor.schema.js';

const tags = ['Vendors'];

/** Module 2 routes (mounted under /api/v1). */
export function registerVendorRoutes(api: ApiRouter, c: VendorController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'vendors', action)];

  api.endpoint({
    method: 'get', path: '/vendors', summary: 'Vendors (search, filter, sort, paginate)', tags, auth: 'session',
    query: VendorListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of vendors with payable balances', schema: z.array(VendorSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/vendors/duplicate-check', summary: 'Find vendors sharing a name, GSTIN, PAN or e-mail', tags, auth: 'session',
    query: DuplicateCheckQuery, middleware: can('view'),
    success: { status: 200, description: 'Possible duplicates', schema: z.array(z.object({ id: z.string(), displayName: z.string(), gstin: z.string().nullable(), pan: z.string().nullable(), email: z.string().nullable(), status: z.string() })) },
    errors: [400, 401, 403], handler: (req, { query }) => c.duplicates(req, query),
  });
  api.endpoint({
    method: 'get', path: '/vendors/export', summary: 'Export all vendors (CSV)', tags, auth: 'session',
    middleware: can('export'),
    success: { status: 200, description: 'CSV file', contentType: 'text/csv' },
    errors: [401, 403], handler: (req, _input, res) => c.export(req, res),
  });
  api.endpoint({
    method: 'post', path: '/vendors/import', summary: 'Import vendors (all-or-nothing)', tags, auth: 'session',
    body: ImportBody, middleware: can('create'),
    success: { status: 201, description: 'Imported', schema: z.object({ created: z.number() }) },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.import(req, body),
  });
  api.endpoint({
    method: 'get', path: '/vendors/:id', summary: 'One vendor with addresses, contacts and payable', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Vendor', schema: VendorDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/vendors', summary: 'Create a vendor', tags, auth: 'session',
    description: 'GST treatment, GSTIN, PAN and source of supply are checked together. An opening balance is posted to the ledger (Dr Opening Balance Offset / Cr Accounts Payable).',
    body: VendorCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Created', schema: VendorDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/vendors/:id', summary: 'Update a vendor', tags, auth: 'session',
    description: 'Partial update guarded by version. addresses / contactPersons, when given, replace the lists. Changing the opening balance reverses and re-posts it.',
    params: IdParam, body: VendorUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: VendorDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/vendors/:id/status', summary: 'Activate or deactivate a vendor', tags, auth: 'session',
    params: IdParam, body: StatusBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: VendorDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.setStatus(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/vendors/:id', summary: 'Delete a vendor that has never been used', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/vendors/:id/statement', summary: 'Statement of account (from the payable ledger)', tags, auth: 'session',
    params: IdParam, query: StatementQuery, middleware: can('view'),
    success: { status: 200, description: 'Statement', schema: StatementDto },
    errors: [400, 401, 403, 404], handler: (req, { params, query }) => c.statement(req, params.id, query),
  });
}
