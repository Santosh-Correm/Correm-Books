import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { PurchaseReturnController } from '../controllers/purchase-return.controller.js';
import { PurchaseReturnDto, PurchaseReturnSummaryDto, ReturnableQuantitiesDto } from '../dto/purchase-return.dto.js';
import { VendorCreditDto } from '../dto/vendor-credit.dto.js';
import {
  PurchaseReturnCreateBody,
  PurchaseReturnListQuery,
  PurchaseReturnUpdateBody,
  PurchaseReturnVersionBody,
  PurchaseReturnVoidBody,
  ReturnableQuantitiesQuery,
} from '../validators/purchase-return.schema.js';

const tags = ['Purchases'];

/** Purchase return routes (Module 4, mounted under /api/v1). */
export function registerPurchaseReturnRoutes(api: ApiRouter, c: PurchaseReturnController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'purchases', action)];

  api.endpoint({
    method: 'get', path: '/purchase-returns', summary: 'Purchase returns (filter by status incl. credited, vendor, bill, dates; search; paginate)', tags, auth: 'session',
    query: PurchaseReturnListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of purchase returns', schema: z.array(PurchaseReturnSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/purchase-returns/:id', summary: 'One purchase return with lines, its bill and its vendor credit', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Purchase return', schema: PurchaseReturnDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/bills/:id/returnable-quantities', summary: 'Per bill line: billed, already returned and still returnable quantities', tags, auth: 'session',
    description: 'Returned counts every purchase return of the bill that is not void (drafts included).',
    params: IdParam, query: ReturnableQuantitiesQuery, middleware: can('view'),
    success: { status: 200, description: 'Returnable quantities', schema: ReturnableQuantitiesDto },
    errors: [400, 401, 403, 404], handler: (req, { params, query }) => c.returnable(req, params.id, query.excludePurchaseReturnId),
  });
  api.endpoint({
    method: 'post', path: '/purchase-returns', summary: 'Create a draft purchase return against an approved bill', tags, auth: 'session',
    description: 'Give the quantity going back per bill line. Rate, discount, GST rate, account and HSN/SAC come from the bill line; GST is computed on the server with the bill’s source of supply and reverse charge. Nothing is posted.',
    body: PurchaseReturnCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft purchase return', schema: PurchaseReturnDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/purchase-returns/:id', summary: 'Edit a draft purchase return (date, reason, notes, quantities)', tags, auth: 'session',
    params: IdParam, body: PurchaseReturnUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated draft', schema: PurchaseReturnDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/purchase-returns/:id', summary: 'Delete a draft purchase return', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/purchase-returns/:id/mark-returned', summary: 'Mark the goods as sent back to the vendor (draft → returned; nothing is posted)', tags, auth: 'session',
    params: IdParam, body: PurchaseReturnVersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Returned purchase return', schema: PurchaseReturnDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.markReturned(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/purchase-returns/:id/void', summary: 'Void a returned purchase return that is not credited (drafts are deleted instead)', tags, auth: 'session',
    params: IdParam, body: PurchaseReturnVoidBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided purchase return', schema: PurchaseReturnDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.void(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/purchase-returns/:id/vendor-credit', summary: 'Create a draft vendor credit for the returned goods', tags, auth: 'session',
    description: 'For a returned purchase return that is not credited yet. The draft vendor credit references the bill and has the return’s lines; approve it to post the debit note. While that vendor credit is not void the return shows as credited.',
    params: IdParam, middleware: can('create'),
    success: { status: 201, description: 'Draft vendor credit linked to the return', schema: VendorCreditDto },
    errors: [401, 403, 404, 409, 422], handler: (req, { params }) => c.createVendorCredit(req, params.id),
  });
}
