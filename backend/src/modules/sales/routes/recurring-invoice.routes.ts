import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { RecurringInvoiceController } from '../controllers/recurring-invoice.controller.js';
import { RecurringGenerationDto, RecurringInvoiceDto, RecurringInvoiceSummaryDto } from '../dto/recurring-invoice.dto.js';
import { RecurringInvoiceCreateBody, RecurringInvoiceListQuery, RecurringInvoiceUpdateBody, RecurringVersionBody } from '../validators/recurring-invoice.schema.js';

const tags = ['Sales'];

/** Module 3 routes for recurring invoice profiles (mounted under /api/v1). */
export function registerRecurringInvoiceRoutes(api: ApiRouter, c: RecurringInvoiceController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'sales', action)];

  api.endpoint({
    method: 'get', path: '/recurring-invoices', summary: 'Recurring invoice profiles: filter by status and customer; search by name; paginate', tags, auth: 'session',
    query: RecurringInvoiceListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of profiles', schema: z.array(RecurringInvoiceSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/recurring-invoices/:id', summary: 'One profile with its lines and the invoices it made', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Recurring invoice profile', schema: RecurringInvoiceDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/recurring-invoices', summary: 'Create a recurring invoice profile', tags, auth: 'session',
    description:
      'The start date must be today or later. When the first invoice is due today it is made right after the profile is saved; if that fails the profile is still saved and lastError says why. Approving automatically needs the approve permission.',
    body: RecurringInvoiceCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Profile', schema: RecurringInvoiceDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/recurring-invoices/:id', summary: 'Edit a profile', tags, auth: 'session',
    description: 'A schedule change recomputes the next invoice date: the first occurrence on or after today that is later than the last invoice. The start date may only move to today or later.',
    params: IdParam, body: RecurringInvoiceUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Profile', schema: RecurringInvoiceDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/recurring-invoices/:id', summary: 'Delete a profile (the invoices it made are kept)', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/recurring-invoices/:id/stop', summary: 'Stop an active profile (no invoices until it is resumed)', tags, auth: 'session',
    params: IdParam, body: RecurringVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Profile', schema: RecurringInvoiceDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.stop(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/recurring-invoices/:id/resume', summary: 'Resume a stopped profile from today', tags, auth: 'session',
    description: 'Occurrences missed while stopped are skipped. An invoice due today is made right away. With no occurrence left the profile expires. A profile that approves its invoices automatically may only be resumed by someone who may approve invoices (403 otherwise).',
    params: IdParam, body: RecurringVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Profile', schema: RecurringInvoiceDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.resume(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/recurring-invoices/:id/generate', summary: 'Create due invoices now', tags, auth: 'session',
    description: 'Makes the invoice of every occurrence dated today or earlier that has none yet (each occurrence at most once). 422 when nothing is due. A profile that approves automatically approves them only when the user may approve invoices; otherwise they stay drafts and the profile says why.',
    params: IdParam, middleware: can('create'),
    success: { status: 201, description: 'The invoices made and the profile', schema: RecurringGenerationDto },
    errors: [401, 403, 404, 409, 422], handler: (req, { params }) => c.generate(req, params.id),
  });
}
