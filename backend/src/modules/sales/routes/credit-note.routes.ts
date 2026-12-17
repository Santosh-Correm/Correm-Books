import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { CreditNoteController } from '../controllers/credit-note.controller.js';
import { CreditNoteDto, CreditNoteSummaryDto } from '../dto/credit-note.dto.js';
import { CreditApplyBody, CreditNoteCreateBody, CreditNoteListQuery, CreditNoteUpdateBody, CreditRefundBody, SubIdParams } from '../validators/credit-note.schema.js';
import { ReasonBody, VersionBody } from '../validators/sales.schema.js';

const tags = ['Sales'];

/** Credit note routes (Module 3, mounted under /api/v1). */
export function registerCreditNoteRoutes(api: ApiRouter, c: CreditNoteController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'sales', action)];

  api.endpoint({
    method: 'get', path: '/credit-notes', summary: 'Credit notes (filter by status, customer, invoice, dates; search; paginate)', tags, auth: 'session',
    query: CreditNoteListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of credit notes', schema: z.array(CreditNoteSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/credit-notes/:id', summary: 'One credit note with lines, applications and refunds', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Credit note', schema: CreditNoteDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/credit-notes', summary: 'Create a draft credit note', tags, auth: 'session',
    description: 'Amounts and GST are computed on the server exactly as for invoices. Optionally references the invoice being corrected.',
    body: CreditNoteCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft credit note', schema: CreditNoteDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/credit-notes/:id', summary: 'Edit a draft credit note', tags, auth: 'session',
    params: IdParam, body: CreditNoteUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated draft', schema: CreditNoteDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/credit-notes/:id', summary: 'Delete a draft credit note', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/credit-notes/:id/approve', summary: 'Approve a draft and post it to the ledger', tags, auth: 'session',
    description: 'Dr income and Output GST / Cr Accounts Receivable (the invoice posting reversed). Checks the books lock date.',
    params: IdParam, body: VersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Open credit note', schema: CreditNoteDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.approve(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/credit-notes/:id/applications', summary: 'Apply credit to open invoices of the same customer', tags, auth: 'session',
    params: IdParam, body: CreditApplyBody, middleware: can('edit'),
    success: { status: 200, description: 'Credit note', schema: CreditNoteDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.apply(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/credit-notes/:id/applications/:subId', summary: 'Remove one application (the invoice is due again)', tags, auth: 'session',
    params: SubIdParams, middleware: can('edit'),
    success: { status: 200, description: 'Credit note', schema: CreditNoteDto },
    errors: [401, 403, 404, 409, 422], handler: (req, { params }) => c.removeApplication(req, params.id, params.subId),
  });
  api.endpoint({
    method: 'post', path: '/credit-notes/:id/refunds', summary: 'Refund part of the credit to the customer', tags, auth: 'session',
    description: 'Posts Dr Accounts Receivable / Cr the bank or cash account. Requires an Idempotency-Key header; a retry returns the original result.',
    params: IdParam, body: CreditRefundBody, middleware: can('create'),
    success: { status: 201, description: 'Credit note', schema: CreditNoteDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }, res) => c.refund(req, res, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/credit-notes/:id/refunds/:subId/void', summary: 'Void a refund (reverses its posting)', tags, auth: 'session',
    params: SubIdParams, body: ReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Credit note', schema: CreditNoteDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidRefund(req, params.id, params.subId, body.reason),
  });
  api.endpoint({
    method: 'post', path: '/credit-notes/:id/void', summary: 'Void a credit note without applications or refunds (reverses its posting)', tags, auth: 'session',
    params: IdParam, body: ReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided credit note', schema: CreditNoteDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.void(req, params.id, body.reason),
  });
}
