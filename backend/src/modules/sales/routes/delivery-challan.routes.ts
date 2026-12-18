import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { DeliveryChallanController } from '../controllers/delivery-challan.controller.js';
import { DeliveryChallanDto, DeliveryChallanSummaryDto } from '../dto/delivery-challan.dto.js';
import { InvoiceDto } from '../dto/sales.dto.js';
import {
  ChallanInvoiceBody,
  ChallanVersionBody,
  ChallanVoidBody,
  DeliveryChallanCreateBody,
  DeliveryChallanListQuery,
  DeliveryChallanUpdateBody,
} from '../validators/delivery-challan.schema.js';

const tags = ['Sales'];

/** Module 3 routes for delivery challans (mounted under /api/v1). Nothing here posts to the ledger. */
export function registerDeliveryChallanRoutes(api: ApiRouter, c: DeliveryChallanController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'sales', action)];

  api.endpoint({
    method: 'get', path: '/delivery-challans', summary: 'Delivery challans: filter by status (incl. invoiced), type, customer, dates; search; paginate', tags, auth: 'session',
    query: DeliveryChallanListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of delivery challans', schema: z.array(DeliveryChallanSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/delivery-challans/:id', summary: 'One delivery challan with its lines and linked invoice', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Delivery challan', schema: DeliveryChallanDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/delivery-challans', summary: 'Create a draft delivery challan', tags, auth: 'session',
    description: 'Goods sent without a sale (job work, supply on approval, liquid gas, others). Nothing is posted; amounts and GST are computed on the server as for an invoice.',
    body: DeliveryChallanCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft delivery challan', schema: DeliveryChallanDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/delivery-challans/:id', summary: 'Edit a draft challan, or an open / delivered one that is not invoiced', tags, auth: 'session',
    params: IdParam, body: DeliveryChallanUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Delivery challan', schema: DeliveryChallanDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/delivery-challans/:id', summary: 'Delete a draft delivery challan', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  for (const [verb, to, summary] of [
    ['issue', 'issue', 'Mark a draft challan as open (the goods are on their way)'],
    ['deliver', 'deliver', 'Mark an open challan as delivered'],
    ['return', 'return', 'Record that the goods of an open or delivered challan came back (not while invoiced)'],
    ['reopen', 'reopen', 'Convert a delivered or returned challan that is not invoiced back to open'],
  ] as const) {
    api.endpoint({
      method: 'post', path: `/delivery-challans/:id/${verb}`, summary, tags, auth: 'session',
      params: IdParam, body: ChallanVersionBody, middleware: can('edit'),
      success: { status: 200, description: 'Delivery challan', schema: DeliveryChallanDto },
      errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.transition(req, params.id, to, body.version),
    });
  }
  api.endpoint({
    method: 'post', path: '/delivery-challans/:id/void', summary: 'Void an open or delivered challan that is not invoiced (drafts are deleted instead)', tags, auth: 'session',
    params: IdParam, body: ChallanVoidBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided delivery challan', schema: DeliveryChallanDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.void(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/delivery-challans/:id/invoice', summary: 'Convert an open or delivered challan into a draft invoice', tags, auth: 'session',
    description: 'Copies customer, lines and prices into a draft invoice (tax recomputed) and links it. While that invoice is not void the challan counts as invoiced; voiding the invoice frees it, deleting the draft removes the link.',
    params: IdParam, body: ChallanInvoiceBody, middleware: can('create'),
    success: { status: 201, description: 'Draft invoice linked to the challan', schema: InvoiceDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.invoice(req, params.id, body),
  });
}
