import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { PurchasesController } from '../controllers/purchases.controller.js';
import { BillDto, BillSummaryDto, VendorPaymentDto } from '../dto/purchases.dto.js';
import { BillCreateBody, BillListQuery, BillUpdateBody, ReasonBody, VendorAllocationBody, VendorPaymentCreateBody, VendorPaymentListQuery, VersionBody } from '../validators/purchases.schema.js';

const tags = ['Purchases'];

/** Module 4 routes (mounted under /api/v1). */
export function registerPurchaseRoutes(api: ApiRouter, c: PurchasesController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'purchases', action)];

  api.endpoint({
    method: 'get', path: '/bills', summary: 'Bills (filter by status, vendor, dates, overdue; search; sort; paginate)', tags, auth: 'session',
    query: BillListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of bills', schema: z.array(BillSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listBills(req, query),
  });
  api.endpoint({
    method: 'get', path: '/bills/:id', summary: 'One bill with lines and tax breakdown', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Bill', schema: BillDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getBill(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/bills', summary: 'Enter a vendor bill (draft)', tags, auth: 'session',
    description: 'Totals and GST are computed on the server. A second bill with the same vendor bill number is refused as a likely duplicate.',
    body: BillCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft bill', schema: BillDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createBill(req, body),
  });
  api.endpoint({
    method: 'put', path: '/bills/:id', summary: 'Edit a draft bill', tags, auth: 'session',
    params: IdParam, body: BillUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated draft', schema: BillDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateBill(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/bills/:id', summary: 'Delete a draft bill', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteBill(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/bills/:id/approve', summary: 'Approve a draft bill and post it to the ledger', tags, auth: 'session',
    params: IdParam, body: VersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Open bill', schema: BillDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.approveBill(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/bills/:id/void', summary: 'Void an unpaid bill (reverses its posting)', tags, auth: 'session',
    params: IdParam, body: ReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided bill', schema: BillDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidBill(req, params.id, body.reason),
  });
  api.endpoint({
    method: 'get', path: '/vendor-payments', summary: 'Payments made', tags, auth: 'session',
    query: VendorPaymentListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of payments', schema: z.array(VendorPaymentDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listPayments(req, query),
  });
  api.endpoint({
    method: 'get', path: '/vendor-payments/:id', summary: 'One vendor payment with its allocations', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Payment', schema: VendorPaymentDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getPayment(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/vendor-payments', summary: 'Record a payment made to a vendor', tags, auth: 'session',
    description: 'Records a payment made outside CORREM BOOKS (no money is moved). Posts Dr Accounts Payable / Cr the paid-through account. Requires an Idempotency-Key header.',
    body: VendorPaymentCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Payment', schema: VendorPaymentDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { body }, res) => c.recordPayment(req, res, body),
  });
  api.endpoint({
    method: 'post', path: '/vendor-payments/:id/allocations', summary: 'Apply unused payment amount to bills', tags, auth: 'session',
    params: IdParam, body: VendorAllocationBody, middleware: can('edit'),
    success: { status: 200, description: 'Payment', schema: VendorPaymentDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.allocatePayment(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/vendor-payments/:id/void', summary: 'Void a vendor payment (releases allocations, reverses posting)', tags, auth: 'session',
    params: IdParam, body: ReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided payment', schema: VendorPaymentDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidPayment(req, params.id, body.reason),
  });
}
