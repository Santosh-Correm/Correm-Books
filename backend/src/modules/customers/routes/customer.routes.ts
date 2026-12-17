import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { CustomerController } from '../controllers/customer.controller.js';
import { CustomerDto, CustomerSummaryDto, StatementDto } from '../dto/customer.dto.js';
import { CustomerCreateBody, CustomerListQuery, CustomerUpdateBody, DuplicateCheckQuery, ImportBody, StatementQuery, StatusBody } from '../validators/customer.schema.js';

const tags = ['Customers'];

/** Module 1 routes (mounted under /api/v1). */
export function registerCustomerRoutes(api: ApiRouter, c: CustomerController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'customers', action)];

  api.endpoint({
    method: 'get', path: '/customers', summary: 'Customers (search, filter, sort, paginate)', tags, auth: 'session',
    query: CustomerListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of customers with receivable balances', schema: z.array(CustomerSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/customers/duplicate-check', summary: 'Find customers sharing a name, GSTIN, PAN or e-mail', tags, auth: 'session',
    query: DuplicateCheckQuery, middleware: can('view'),
    success: { status: 200, description: 'Possible duplicates', schema: z.array(z.object({ id: z.string(), displayName: z.string(), gstin: z.string().nullable(), pan: z.string().nullable(), email: z.string().nullable(), status: z.string() })) },
    errors: [400, 401, 403], handler: (req, { query }) => c.duplicates(req, query),
  });
  api.endpoint({
    method: 'get', path: '/customers/export', summary: 'Export all customers (CSV)', tags, auth: 'session',
    middleware: can('export'),
    success: { status: 200, description: 'CSV file', contentType: 'text/csv' },
    errors: [401, 403], handler: (req, _input, res) => c.export(req, res),
  });
  api.endpoint({
    method: 'post', path: '/customers/import', summary: 'Import customers (all-or-nothing)', tags, auth: 'session',
    body: ImportBody, middleware: can('create'),
    success: { status: 201, description: 'Imported', schema: z.object({ created: z.number() }) },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.import(req, body),
  });
  api.endpoint({
    method: 'get', path: '/customers/:id', summary: 'One customer with addresses, contacts and receivable', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Customer', schema: CustomerDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/customers', summary: 'Create a customer', tags, auth: 'session',
    description: 'GST treatment, GSTIN, PAN and place of supply are checked together. An opening balance is posted to the ledger (Dr Accounts Receivable / Cr Opening Balance Offset).',
    body: CustomerCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Created', schema: CustomerDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/customers/:id', summary: 'Update a customer', tags, auth: 'session',
    description: 'Partial update guarded by version. addresses / contactPersons, when given, replace the lists. Changing the opening balance reverses and re-posts it.',
    params: IdParam, body: CustomerUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: CustomerDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/customers/:id/status', summary: 'Activate or deactivate a customer', tags, auth: 'session',
    params: IdParam, body: StatusBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: CustomerDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.setStatus(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/customers/:id', summary: 'Delete a customer that has never been used', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/customers/:id/statement', summary: 'Statement of account (from the receivable ledger)', tags, auth: 'session',
    params: IdParam, query: StatementQuery, middleware: can('view'),
    success: { status: 200, description: 'Statement', schema: StatementDto },
    errors: [400, 401, 403, 404], handler: (req, { params, query }) => c.statement(req, params.id, query),
  });
}
