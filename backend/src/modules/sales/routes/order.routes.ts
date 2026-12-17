import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { OrderController } from '../controllers/order.controller.js';
import { EstimateConversionDto, EstimateDto, EstimateSummaryDto, SalesOrderDto, SalesOrderSummaryDto } from '../dto/order.dto.js';
import { InvoiceDto } from '../dto/sales.dto.js';
import {
  EstimateConvertBody,
  EstimateCreateBody,
  EstimateListQuery,
  EstimateUpdateBody,
  OrderInvoiceBody,
  OrderVersionBody,
  OrderVoidBody,
  SalesOrderCreateBody,
  SalesOrderListQuery,
  SalesOrderUpdateBody,
} from '../validators/order.schema.js';

const tags = ['Sales'];

/** Module 3 routes for estimates and sales orders (mounted under /api/v1). */
export function registerOrderRoutes(api: ApiRouter, c: OrderController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'sales', action)];

  // ---- estimates ------------------------------------------------------------------
  api.endpoint({
    method: 'get', path: '/estimates', summary: 'Estimates (quotes): filter by status, customer, dates; search; paginate', tags, auth: 'session',
    query: EstimateListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of estimates', schema: z.array(EstimateSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listEstimates(req, query),
  });
  api.endpoint({
    method: 'get', path: '/estimates/:id', summary: 'One estimate with lines and the documents made from it', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Estimate', schema: EstimateDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getEstimate(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/estimates', summary: 'Create a draft estimate', tags, auth: 'session',
    description: 'Nothing is posted. Amounts and GST are computed on the server exactly as for an invoice.',
    body: EstimateCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft estimate', schema: EstimateDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createEstimate(req, body),
  });
  api.endpoint({
    method: 'put', path: '/estimates/:id', summary: 'Edit a draft or sent estimate', tags, auth: 'session',
    params: IdParam, body: EstimateUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Estimate', schema: EstimateDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateEstimate(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/estimates/:id', summary: 'Delete an estimate that was not converted', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteEstimate(req, params.id),
  });
  for (const [verb, to, summary] of [
    ['mark-sent', 'sent', 'Mark a draft estimate as sent to the customer'],
    ['accept', 'accepted', 'Record that the customer accepted the estimate'],
    ['decline', 'declined', 'Record that the customer declined the estimate'],
  ] as const) {
    api.endpoint({
      method: 'post', path: `/estimates/:id/${verb}`, summary, tags, auth: 'session',
      params: IdParam, body: OrderVersionBody, middleware: can('edit'),
      success: { status: 200, description: 'Estimate', schema: EstimateDto },
      errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.estimateTransition(req, params.id, to, body.version),
    });
  }
  api.endpoint({
    method: 'post', path: '/estimates/:id/convert', summary: 'Convert an estimate into a draft invoice or sales order', tags, auth: 'session',
    description: 'Copies customer, lines and prices; tax is recomputed on the new document. Deleting that draft makes the estimate accepted again.',
    params: IdParam, body: EstimateConvertBody, middleware: can('create'),
    success: { status: 201, description: 'The converted estimate and the new document', schema: EstimateConversionDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.convertEstimate(req, params.id, body),
  });

  // ---- sales orders ---------------------------------------------------------------
  api.endpoint({
    method: 'get', path: '/sales-orders', summary: 'Sales orders: filter by status, customer, dates; search; paginate', tags, auth: 'session',
    query: SalesOrderListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of sales orders', schema: z.array(SalesOrderSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listOrders(req, query),
  });
  api.endpoint({
    method: 'get', path: '/sales-orders/:id', summary: 'One sales order with per-line invoiced quantities', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Sales order', schema: SalesOrderDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getOrder(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/sales-orders', summary: 'Create a draft sales order', tags, auth: 'session',
    body: SalesOrderCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft sales order', schema: SalesOrderDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createOrder(req, body),
  });
  api.endpoint({
    method: 'put', path: '/sales-orders/:id', summary: 'Edit a draft order, or a confirmed one without invoices', tags, auth: 'session',
    params: IdParam, body: SalesOrderUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Sales order', schema: SalesOrderDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateOrder(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/sales-orders/:id', summary: 'Delete a draft sales order', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteOrder(req, params.id),
  });
  for (const [verb, to, summary, action] of [
    ['confirm', 'confirm', 'Confirm a draft order (it can then be invoiced)', 'approve'],
    ['close', 'close', 'Close a confirmed order by hand (no more invoices against it)', 'approve'],
    ['reopen', 'reopen', 'Reopen a closed order that has quantities left', 'approve'],
  ] as const) {
    api.endpoint({
      method: 'post', path: `/sales-orders/:id/${verb}`, summary, tags, auth: 'session',
      params: IdParam, body: OrderVersionBody, middleware: can(action),
      success: { status: 200, description: 'Sales order', schema: SalesOrderDto },
      errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.orderTransition(req, params.id, to, body.version),
    });
  }
  api.endpoint({
    method: 'post', path: '/sales-orders/:id/void', summary: 'Void a confirmed order without invoices (drafts are deleted instead)', tags, auth: 'session',
    params: IdParam, body: OrderVoidBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided sales order', schema: SalesOrderDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidOrder(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/sales-orders/:id/invoice', summary: 'Create a draft invoice for what is left on the order', tags, auth: 'session',
    description: 'One invoice line per order line with quantity left (ordered minus what is on invoices that are not void). Edit the draft to invoice less.',
    params: IdParam, body: OrderInvoiceBody, middleware: can('create'),
    success: { status: 201, description: 'Draft invoice linked to the order', schema: InvoiceDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.invoiceOrder(req, params.id, body),
  });
}
