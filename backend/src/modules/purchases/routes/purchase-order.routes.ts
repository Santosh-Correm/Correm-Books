import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { PurchaseOrderController } from '../controllers/purchase-order.controller.js';
import { PurchaseOrderDto, PurchaseOrderSummaryDto } from '../dto/purchase-order.dto.js';
import { BillDto } from '../dto/purchases.dto.js';
import {
  PurchaseOrderBillBody,
  PurchaseOrderCreateBody,
  PurchaseOrderListQuery,
  PurchaseOrderUpdateBody,
  PurchaseOrderVersionBody,
  PurchaseOrderVoidBody,
} from '../validators/purchase-order.schema.js';

const tags = ['Purchases'];

/** Module 4 routes for purchase orders (mounted under /api/v1). */
export function registerPurchaseOrderRoutes(api: ApiRouter, c: PurchaseOrderController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'purchases', action)];

  api.endpoint({
    method: 'get', path: '/purchase-orders', summary: 'Purchase orders: filter by status, vendor, dates; search; paginate', tags, auth: 'session',
    query: PurchaseOrderListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of purchase orders', schema: z.array(PurchaseOrderSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/purchase-orders/:id', summary: 'One purchase order with per-line billed quantities', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Purchase order', schema: PurchaseOrderDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/purchase-orders', summary: 'Create a draft purchase order', tags, auth: 'session',
    description: 'Nothing is posted. Amounts and GST are computed on the server exactly as for a bill.',
    body: PurchaseOrderCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft purchase order', schema: PurchaseOrderDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/purchase-orders/:id', summary: 'Edit a draft order, or an issued one without bills', tags, auth: 'session',
    params: IdParam, body: PurchaseOrderUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Purchase order', schema: PurchaseOrderDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/purchase-orders/:id', summary: 'Delete a draft purchase order', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  for (const [verb, summary] of [
    ['issue', 'Issue a draft order to the vendor (it can then be billed)'],
    ['close', 'Close an issued order by hand (no more bills against it)'],
    ['reopen', 'Reopen a closed order that has quantities left'],
  ] as const) {
    api.endpoint({
      method: 'post', path: `/purchase-orders/:id/${verb}`, summary, tags, auth: 'session',
      params: IdParam, body: PurchaseOrderVersionBody, middleware: can('approve'),
      success: { status: 200, description: 'Purchase order', schema: PurchaseOrderDto },
      errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.transition(req, params.id, verb, body.version),
    });
  }
  api.endpoint({
    method: 'post', path: '/purchase-orders/:id/void', summary: 'Cancel an issued order without bills (drafts are deleted instead)', tags, auth: 'session',
    params: IdParam, body: PurchaseOrderVoidBody, middleware: can('approve'),
    success: { status: 200, description: 'Cancelled purchase order', schema: PurchaseOrderDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.void(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/purchase-orders/:id/bill', summary: 'Create a draft bill for what is left on the order', tags, auth: 'session',
    description: "One bill line per order line with quantity left (ordered minus what is on bills that are not void). Give the vendor's invoice number; edit the draft to bill less.",
    params: IdParam, body: PurchaseOrderBillBody, middleware: can('create'),
    success: { status: 201, description: 'Draft bill linked to the order', schema: BillDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.bill(req, params.id, body),
  });
}
