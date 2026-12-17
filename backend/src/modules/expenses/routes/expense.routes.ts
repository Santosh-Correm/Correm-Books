import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { ExpenseController } from '../controllers/expense.controller.js';
import { ExpenseDto, ExpenseSummaryDto } from '../dto/expense.dto.js';
import { ExpenseCreateBody, ExpenseListQuery, ExpenseReasonBody, ExpenseUpdateBody, ExpenseVersionBody, ExpenseVoidBody, ReimburseBody } from '../validators/expense.schema.js';

const tags = ['Expenses'];

/** Expense routes (Module 10, mounted under /api/v1). */
export function registerExpenseRoutes(api: ApiRouter, c: ExpenseController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'expenses', action)];

  api.endpoint({
    method: 'get', path: '/expenses', summary: 'Expenses (filter by status, paid by, vendor, customer, billable, dates; search; sort; paginate)', tags, auth: 'session',
    query: ExpenseListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of expenses', schema: z.array(ExpenseSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/expenses/:id', summary: 'One expense with its lines, approval and reimbursement', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Expense', schema: ExpenseDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/expenses', summary: 'Record a draft expense', tags, auth: 'session',
    description: 'Paid by the company (through a bank, cash or card account) or by an employee (reimbursed later). GST is computed on the server; input tax is claimed when the business is GST-registered.',
    body: ExpenseCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft expense', schema: ExpenseDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/expenses/:id', summary: 'Edit a draft or rejected expense (a rejected one returns to draft)', tags, auth: 'session',
    params: IdParam, body: ExpenseUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated draft', schema: ExpenseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/expenses/:id', summary: 'Delete a draft or rejected expense', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/expenses/:id/submit', summary: 'Submit a draft or rejected expense for approval', tags, auth: 'session',
    params: IdParam, body: ExpenseVersionBody, middleware: can('create'),
    success: { status: 200, description: 'Submitted expense', schema: ExpenseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.submit(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/expenses/:id/approve', summary: 'Approve an expense and post it to the ledger', tags, auth: 'session',
    description: 'Dr the expense account(s) and claimable Input GST / Cr the paid-through account, or Employee Reimbursements when an employee paid. Checks the books lock date.',
    params: IdParam, body: ExpenseVersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Approved expense', schema: ExpenseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.approve(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/expenses/:id/reject', summary: 'Reject a submitted expense with a reason', tags, auth: 'session',
    params: IdParam, body: ExpenseReasonBody, middleware: can('approve'),
    success: { status: 200, description: 'Rejected expense', schema: ExpenseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.reject(req, params.id, body.version, body.reason),
  });
  api.endpoint({
    method: 'post', path: '/expenses/:id/reimbursement', summary: 'Reimburse an approved, employee-paid expense', tags, auth: 'session',
    description: 'Posts Dr Employee Reimbursements / Cr the bank or cash account. Requires an Idempotency-Key header; a retry returns the original result and an expense is never reimbursed twice.',
    params: IdParam, body: ReimburseBody, middleware: can('approve'),
    success: { status: 201, description: 'Reimbursed expense', schema: ExpenseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }, res) => c.reimburse(req, res, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/expenses/:id/reimbursement/void', summary: 'Void the reimbursement (reverses its posting; the expense is unpaid again)', tags, auth: 'session',
    params: IdParam, body: ExpenseVoidBody, middleware: can('approve'),
    success: { status: 200, description: 'Approved expense', schema: ExpenseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidReimbursement(req, params.id, body.reason),
  });
  api.endpoint({
    method: 'post', path: '/expenses/:id/void', summary: 'Void an approved expense (reverses its posting on the expense date)', tags, auth: 'session',
    params: IdParam, body: ExpenseVoidBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided expense', schema: ExpenseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.void(req, params.id, body.reason),
  });
}
