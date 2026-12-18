import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema, PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { EmployeeController } from '../controllers/employee.controller.js';
import { EmployeeDto, EmployeeSummaryDto } from '../dto/employee.dto.js';
import { PayrollHistoryEntryDto } from '../dto/payroll.dto.js';
import { EmployeeCreateBody, EmployeeListQuery, EmployeeUpdateBody, EmployeeVersionBody } from '../validators/employee.schema.js';

const tags = ['Employees'];

/** Employee routes (Module 11, mounted under /api/v1). */
export function registerEmployeeRoutes(api: ApiRouter, c: EmployeeController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'employees', action)];

  api.endpoint({
    method: 'get', path: '/employees', summary: 'Employees (filter by status and department; search; sort; paginate)', tags, auth: 'session',
    query: EmployeeListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of employees', schema: z.array(EmployeeSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/employees/export', summary: 'Export the employee directory (CSV: number, name, department, designation, email, phone, joining date, status)', tags, auth: 'session',
    description: 'Never includes PAN, bank details or pay.',
    middleware: can('export'),
    success: { status: 200, description: 'CSV file', contentType: 'text/csv' },
    errors: [401, 403], handler: (req, _input, res) => c.export(req, res),
  });
  api.endpoint({
    method: 'get', path: '/employees/departments', summary: 'Department names in use (for filters)', tags, auth: 'session',
    middleware: can('view'),
    success: { status: 200, description: 'Department names', schema: z.array(z.string()) },
    errors: [401, 403], handler: (req) => c.departments(req),
  });
  api.endpoint({
    method: 'get', path: '/employees/:id', summary: 'One employee with standing pay; the salary account number is masked (last four digits only)', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Employee', schema: EmployeeDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/employees', summary: 'Add an employee', tags, auth: 'session',
    description: 'The employee number comes from the EMP series when left empty. The salary account number is encrypted at rest and never returned. Standing pay components are entered by the user; nothing statutory is calculated.',
    body: EmployeeCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Employee', schema: EmployeeDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/employees/:id', summary: 'Edit an employee (salary components are replaced when sent; omit the account number to keep the stored one)', tags, auth: 'session',
    params: IdParam, body: EmployeeUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Employee', schema: EmployeeDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/employees/:id', summary: 'Delete an employee never used on a payroll run, project or timesheet', tags, auth: 'session',
    description: 'Refused with 409 (rule employee_in_use) once the employee has been used; deactivate them instead.',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/employees/:id/activate', summary: 'Activate an employee', tags, auth: 'session',
    params: IdParam, body: EmployeeVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Employee', schema: EmployeeDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.setStatus(req, params.id, body.version, 'active'),
  });
  api.endpoint({
    method: 'post', path: '/employees/:id/deactivate', summary: 'Deactivate an employee (kept for history; cannot be put on new payroll runs)', tags, auth: 'session',
    params: IdParam, body: EmployeeVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Employee', schema: EmployeeDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.setStatus(req, params.id, body.version, 'inactive'),
  });
  api.endpoint({
    method: 'get', path: '/employees/:id/payroll-history', summary: "Payroll runs an employee is on, with that employee's gross, deductions and net", tags: ['Payroll'], auth: 'session',
    params: IdParam, query: PageQuerySchema, middleware: [requirePermission(events, 'payroll', 'view')],
    success: { status: 200, description: 'Page of payroll runs', schema: z.array(PayrollHistoryEntryDto), meta: PageMetaSchema },
    errors: [400, 401, 403, 404], handler: (req, { params, query }) => c.payrollHistory(req, params.id, query),
  });
}
