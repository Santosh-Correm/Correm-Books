import type { ApiRouter } from '../../../common/http/endpoint.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { PayrollController } from '../controllers/payroll.controller.js';
import { PayrollDefaultsDto, PayrollListMetaDto, PayrollRunDto, PayrollRunSummaryDto } from '../dto/payroll.dto.js';
import { PayrollCreateBody, PayrollListQuery, PayrollPayBody, PayrollUpdateBody, PayrollVersionBody, PayrollVoidBody } from '../validators/payroll.schema.js';

const tags = ['Payroll'];
const MANUAL = 'Manual payroll: every earning and deduction is entered by the user. CORREM BOOKS does not calculate PF, ESI, professional tax or TDS and does not file statutory returns.';

/** Payroll run routes (Module 11, mounted under /api/v1). */
export function registerPayrollRoutes(api: ApiRouter, c: PayrollController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'payroll', action)];

  api.endpoint({
    method: 'get', path: '/payroll-runs', summary: 'Payroll runs (filter by status and pay date; search the number; paginate) with totals', tags, auth: 'session',
    query: PayrollListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of payroll runs', schema: z.array(PayrollRunSummaryDto), meta: PayrollListMetaDto },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/payroll-runs/defaults', summary: 'What a new payroll run starts from: active employees with standing pay, usable accounts and suggestions', tags, auth: 'session',
    description: `${MANUAL} Accounts are suggested only when they already exist in the chart; none are created.`,
    middleware: can('view'),
    success: { status: 200, description: 'Defaults', schema: PayrollDefaultsDto },
    errors: [401, 403], handler: (req) => c.defaults(req),
  });
  api.endpoint({
    method: 'get', path: '/payroll-runs/:id', summary: 'One payroll run with each employee\'s components, its accounts and ledger postings', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Payroll run', schema: PayrollRunDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/payroll-runs', summary: 'Create a draft payroll run', tags, auth: 'session',
    description: `${MANUAL} The server sums each line (gross = earnings, net = gross − deductions) and the run. Employees must be active and not on another non-void run for an overlapping period.`,
    body: PayrollCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft payroll run', schema: PayrollRunDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/payroll-runs/:id', summary: 'Edit a draft payroll run (lines are replaced when sent)', tags, auth: 'session',
    params: IdParam, body: PayrollUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Draft payroll run', schema: PayrollRunDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/payroll-runs/:id', summary: 'Delete a draft payroll run', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/payroll-runs/:id/approve', summary: 'Approve a draft payroll run and post it to the ledger', tags, auth: 'session',
    description: 'Posts one journal on the pay date: Dr the salary expense account (gross) / Cr the net pay payable account (net) / Cr the deductions account (deductions, when any). Checks the books lock date. A repeated request finds the run approved and posts nothing.',
    params: IdParam, body: PayrollVersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Approved payroll run', schema: PayrollRunDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.approve(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/payroll-runs/:id/pay', summary: 'Record the payment of the net pay of an approved run', tags, auth: 'session',
    description: 'Posts Dr the net pay payable account / Cr the bank or cash account on the payment date. A run is paid once.',
    params: IdParam, body: PayrollPayBody, middleware: can('approve'),
    success: { status: 200, description: 'Paid payroll run', schema: PayrollRunDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.pay(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/payroll-runs/:id/void', summary: 'Void an approved or paid run (reverses its payment and approval postings)', tags, auth: 'session',
    params: IdParam, body: PayrollVoidBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided payroll run', schema: PayrollRunDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.void(req, params.id, body.version, body.reason),
  });
}
