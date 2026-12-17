import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { SalesController } from '../controllers/sales.controller.js';
import { InvoiceDto, InvoiceSummaryDto, PaymentDto } from '../dto/sales.dto.js';
import { AllocationBody, InvoiceCreateBody, InvoiceListQuery, InvoiceUpdateBody, PaymentCreateBody, PaymentListQuery, ReasonBody, VersionBody } from '../validators/sales.schema.js';

const tags = ['Sales'];

/** Module 3 routes (mounted under /api/v1). */
export function registerSalesRoutes(api: ApiRouter, c: SalesController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'sales', action)];

  api.endpoint({
    method: 'get', path: '/invoices', summary: 'Invoices (filter by status, customer, dates, overdue; search; sort; paginate)', tags, auth: 'session',
    query: InvoiceListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of invoices', schema: z.array(InvoiceSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listInvoices(req, query),
  });
  api.endpoint({
    method: 'get', path: '/invoices/:id', summary: 'One invoice with lines and tax breakdown', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Invoice', schema: InvoiceDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getInvoice(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/invoices', summary: 'Create a draft invoice', tags, auth: 'session',
    description: 'All amounts are computed on the server (quantity × rate − discount, GST by place of supply). Client totals are not accepted.',
    body: InvoiceCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft invoice', schema: InvoiceDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createInvoice(req, body),
  });
  api.endpoint({
    method: 'put', path: '/invoices/:id', summary: 'Edit a draft invoice', tags, auth: 'session',
    params: IdParam, body: InvoiceUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated draft', schema: InvoiceDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateInvoice(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/invoices/:id', summary: 'Delete a draft invoice', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteInvoice(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/invoices/:id/approve', summary: 'Approve a draft and post it to the ledger', tags, auth: 'session',
    description: 'Dr Accounts Receivable / Cr income and Output GST. Checks the credit limit and the books lock date.',
    params: IdParam, body: VersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Approved invoice', schema: InvoiceDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.approveInvoice(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/invoices/:id/mark-sent', summary: 'Mark an approved invoice as sent', tags, auth: 'session',
    description: 'Records delivery done outside the app. E-mail delivery from CORREM BOOKS requires the e-mail integration, which is not configured.',
    params: IdParam, middleware: can('edit'),
    success: { status: 200, description: 'Invoice', schema: InvoiceDto },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.markSent(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/invoices/:id/void', summary: 'Void an unpaid invoice (reverses its posting)', tags, auth: 'session',
    params: IdParam, body: ReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided invoice', schema: InvoiceDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidInvoice(req, params.id, body.reason),
  });
  api.endpoint({
    method: 'get', path: '/invoices/:id/journal', summary: 'Journal entries of an invoice (drill-down)', tags, auth: 'session',
    params: IdParam, middleware: [requirePermission(events, 'accounting', 'view')],
    success: { status: 200, description: 'Journal entries', schema: z.array(z.object({ id: z.string(), entryNumber: z.string(), reversalOfId: z.string().nullable() })) },
    errors: [401, 403, 404], handler: (req, { params }) => c.invoiceJournal(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/customer-payments', summary: 'Payments received', tags, auth: 'session',
    query: PaymentListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of payments', schema: z.array(PaymentDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listPayments(req, query),
  });
  api.endpoint({
    method: 'get', path: '/customer-payments/:id', summary: 'One payment with its allocations', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Payment', schema: PaymentDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getPayment(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/customer-payments', summary: 'Record a payment from a customer', tags, auth: 'session',
    description: 'Posts Dr deposit account / Cr Accounts Receivable, then applies allocations. Requires an Idempotency-Key header (8-128 characters); a retry with the same key returns the original payment with the Idempotent-Replayed header.',
    body: PaymentCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Payment', schema: PaymentDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { body }, res) => c.recordPayment(req, res, body),
  });
  api.endpoint({
    method: 'post', path: '/customer-payments/:id/allocations', summary: 'Apply unused payment amount to invoices', tags, auth: 'session',
    params: IdParam, body: AllocationBody, middleware: can('edit'),
    success: { status: 200, description: 'Payment', schema: PaymentDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.allocatePayment(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/customer-payments/:id/void', summary: 'Void a payment (releases allocations, reverses posting)', tags, auth: 'session',
    params: IdParam, body: ReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided payment', schema: PaymentDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidPayment(req, params.id, body.reason),
  });
}
