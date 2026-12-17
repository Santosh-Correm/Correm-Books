import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { VendorCreditController } from '../controllers/vendor-credit.controller.js';
import { VendorCreditDto, VendorCreditSummaryDto } from '../dto/vendor-credit.dto.js';
import { VendorCreditApplyBody, VendorCreditCreateBody, VendorCreditListQuery, VendorCreditUpdateBody, VendorCreditRefundBody, SubIdParams } from '../validators/vendor-credit.schema.js';
import { ReasonBody, VersionBody } from '../validators/purchases.schema.js';

const tags = ['Purchases'];

/** Vendor credit routes (Module 4, mounted under /api/v1). */
export function registerVendorCreditRoutes(api: ApiRouter, c: VendorCreditController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'purchases', action)];

  api.endpoint({
    method: 'get', path: '/vendor-credits', summary: 'Vendor credits (filter by status, vendor, bill, dates; search; paginate)', tags, auth: 'session',
    query: VendorCreditListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of vendor credits', schema: z.array(VendorCreditSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/vendor-credits/:id', summary: 'One vendor credit with lines, applications and refunds', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Vendor credit', schema: VendorCreditDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/vendor-credits', summary: 'Create a draft vendor credit', tags, auth: 'session',
    description: 'Amounts and GST are computed on the server exactly as for bills. Optionally references the bill being corrected.',
    body: VendorCreditCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft vendor credit', schema: VendorCreditDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/vendor-credits/:id', summary: 'Edit a draft vendor credit', tags, auth: 'session',
    params: IdParam, body: VendorCreditUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated draft', schema: VendorCreditDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/vendor-credits/:id', summary: 'Delete a draft vendor credit', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/vendor-credits/:id/approve', summary: 'Approve a draft and post it to the ledger', tags, auth: 'session',
    description: 'Dr Accounts Payable / Cr expense and Input GST (the bill posting reversed). Checks the books lock date.',
    params: IdParam, body: VersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Open vendor credit', schema: VendorCreditDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.approve(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/vendor-credits/:id/applications', summary: 'Apply credit to open bills of the same vendor', tags, auth: 'session',
    params: IdParam, body: VendorCreditApplyBody, middleware: can('edit'),
    success: { status: 200, description: 'Vendor credit', schema: VendorCreditDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.apply(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/vendor-credits/:id/applications/:subId', summary: 'Remove one application (the bill is due again)', tags, auth: 'session',
    params: SubIdParams, middleware: can('edit'),
    success: { status: 200, description: 'Vendor credit', schema: VendorCreditDto },
    errors: [401, 403, 404, 409, 422], handler: (req, { params }) => c.removeApplication(req, params.id, params.subId),
  });
  api.endpoint({
    method: 'post', path: '/vendor-credits/:id/refunds', summary: 'Record money refunded by the vendor', tags, auth: 'session',
    description: 'Posts Dr the bank or cash account / Cr Accounts Payable. Requires an Idempotency-Key header; a retry returns the original result.',
    params: IdParam, body: VendorCreditRefundBody, middleware: can('create'),
    success: { status: 201, description: 'Vendor credit', schema: VendorCreditDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }, res) => c.refund(req, res, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/vendor-credits/:id/refunds/:subId/void', summary: 'Void a refund (reverses its posting)', tags, auth: 'session',
    params: SubIdParams, body: ReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Vendor credit', schema: VendorCreditDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidRefund(req, params.id, params.subId, body.reason),
  });
  api.endpoint({
    method: 'post', path: '/vendor-credits/:id/void', summary: 'Void a vendor credit without applications or refunds (reverses its posting)', tags, auth: 'session',
    params: IdParam, body: ReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided vendor credit', schema: VendorCreditDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.void(req, params.id, body.reason),
  });
}
