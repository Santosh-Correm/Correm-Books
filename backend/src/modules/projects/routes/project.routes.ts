import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { ProjectController } from '../controllers/project.controller.js';
import { ProjectBillingSummaryDto, ProjectDto, ProjectInvoiceResultDto, ProjectSummaryDto, StaffOptionDto, TimeEntryDto, TimeEntryPageMetaDto } from '../dto/project.dto.js';
import {
  ProjectCreateBody,
  ProjectInvoiceBody,
  ProjectListQuery,
  ProjectStaffParams,
  ProjectTaskParams,
  ProjectUpdateBody,
  ProjectVersionBody,
  StaffBody,
  StaffUpdateBody,
  TaskBody,
  TaskUpdateBody,
  TimeEntryCreateBody,
  TimeEntryListQuery,
  TimeEntryUpdateBody,
} from '../validators/project.schema.js';

const tags = ['Projects'];

/** Module 12 routes: projects, tasks, staff, project invoicing and time entries (mounted under /api/v1). */
export function registerProjectRoutes(api: ApiRouter, c: ProjectController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'projects', action)];

  // ---- projects -------------------------------------------------------------------
  api.endpoint({
    method: 'get', path: '/projects/staff-options', summary: 'Active employees who can be put on a project (id, number and name only)', tags, auth: 'session',
    description: 'For staff pickers and logging time; needs only projects:view (no access to employee records).',
    middleware: can('view'),
    success: { status: 200, description: 'Active employees by name', schema: z.array(StaffOptionDto) },
    errors: [401, 403], handler: (req) => c.staffOptions(req),
  });
  api.endpoint({
    method: 'get', path: '/projects', summary: 'Projects: filter by status, customer, billing method; search name or code; paginate', tags, auth: 'session',
    query: ProjectListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of projects with logged and unbilled minutes', schema: z.array(ProjectSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/projects/:id', summary: 'One project with its tasks and staff', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Project', schema: ProjectDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/projects/:id/summary', summary: 'Logged, billed and unbilled time, invoices, budget usage, per task and staff', tags, auth: 'session',
    description:
      'Time is billed while its invoice is not void. The unbilled value is an estimate at current rates; the invoiced amount is before tax. ' +
      'Budget: total project hours = all logged time against the budget; total project cost = invoiced (before tax) plus unbilled time at current rates; hours per task / per staff = logged time of each task / staff member against its budget, with totals.',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Project billing summary', schema: ProjectBillingSummaryDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.summary(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/projects', summary: 'Create a project for a customer, with its first tasks and staff', tags, auth: 'session',
    body: ProjectCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Created project', schema: ProjectDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/projects/:id', summary: 'Edit a project (and, when given, replace its task and staff lists)', tags, auth: 'session',
    description:
      'Guarded by version. Customer and billing method are fixed once the project has invoices that are not void. ' +
      'Changing the budget type clears budgets that no longer apply (the project hours or amount, task budget hours, staff budget hours); hours per task / per staff need at least one task / staff member with budget hours.',
    params: IdParam, body: ProjectUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated project', schema: ProjectDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/projects/:id', summary: 'Delete a project without time entries or invoices', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  for (const [verb, status, summary] of [
    ['activate', 'active', 'Mark an inactive project active again'],
    ['deactivate', 'inactive', 'Mark a project inactive (no more time can be logged)'],
  ] as const) {
    api.endpoint({
      method: 'post', path: `/projects/:id/${verb}`, summary, tags, auth: 'session',
      params: IdParam, body: ProjectVersionBody, middleware: can('edit'),
      success: { status: 200, description: 'Project', schema: ProjectDto },
      errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.setStatus(req, params.id, body.version, status),
    });
  }
  api.endpoint({
    method: 'post', path: '/projects/:id/invoice', summary: "Create one draft invoice for the project's customer", tags, auth: 'session',
    description:
      'Time-based projects: unbilled billable time in [from, to], one line per task (project or task hours) or per staff member (staff hours), quantity = hours (minutes ÷ 60, 2 decimals). ' +
      'Fixed cost: one line for `amount` (default: what is left of the price). Nothing is posted until the draft is approved in Sales; voiding or deleting the invoice frees the time.',
    params: IdParam, body: ProjectInvoiceBody, middleware: [...can('create'), requirePermission(events, 'sales', 'create')],
    success: { status: 201, description: 'Draft invoice made from the project', schema: ProjectInvoiceResultDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.invoice(req, params.id, body),
  });

  // ---- tasks ----------------------------------------------------------------------
  api.endpoint({
    method: 'post', path: '/projects/:id/tasks', summary: 'Add a task to a project', tags, auth: 'session',
    params: IdParam, body: TaskBody, middleware: can('edit'),
    success: { status: 201, description: 'Project with the new task', schema: ProjectDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.addTask(req, params.id, body),
  });
  api.endpoint({
    method: 'put', path: '/projects/:id/tasks/:taskId', summary: 'Edit a task (name, rate, billable, active/inactive)', tags, auth: 'session',
    description: 'Rates and the billable flag apply to time that is not billed yet and to new time.',
    params: ProjectTaskParams, body: TaskUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Project', schema: ProjectDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateTask(req, params.id, params.taskId, body),
  });
  api.endpoint({
    method: 'delete', path: '/projects/:id/tasks/:taskId', summary: 'Delete a task without time (mark it inactive otherwise)', tags, auth: 'session',
    params: ProjectTaskParams, middleware: can('edit'),
    success: { status: 200, description: 'Project', schema: ProjectDto },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteTask(req, params.id, params.taskId),
  });

  // ---- staff ----------------------------------------------------------------------
  api.endpoint({
    method: 'post', path: '/projects/:id/staff', summary: 'Put an active employee on the project staff', tags, auth: 'session',
    params: IdParam, body: StaffBody, middleware: can('edit'),
    success: { status: 201, description: 'Project with the new staff member', schema: ProjectDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.addStaff(req, params.id, body),
  });
  api.endpoint({
    method: 'put', path: '/projects/:id/staff/:staffId', summary: "Change a staff member's hourly rate or budget hours", tags, auth: 'session',
    description: 'A field left out keeps its value; null clears it. Budget minutes apply only to an hours-per-staff budget, which needs at least one staff member with a budget.',
    params: ProjectStaffParams, body: StaffUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Project', schema: ProjectDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateStaff(req, params.id, params.staffId, body),
  });
  api.endpoint({
    method: 'delete', path: '/projects/:id/staff/:staffId', summary: 'Remove a staff member who has not logged time on the project', tags, auth: 'session',
    params: ProjectStaffParams, middleware: can('edit'),
    success: { status: 200, description: 'Project', schema: ProjectDto },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteStaff(req, params.id, params.staffId),
  });

  // ---- time entries ---------------------------------------------------------------
  api.endpoint({
    method: 'get', path: '/time-entries', summary: 'Time entries: filter by project, staff, task, dates, billed / unbilled, billable; paginate', tags, auth: 'session',
    description: 'meta carries minute totals of every entry matching the filters (not only this page).',
    query: TimeEntryListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of time entries, newest day first', schema: z.array(TimeEntryDto), meta: TimeEntryPageMetaDto },
    errors: [400, 401, 403], handler: (req, { query }) => c.listTime(req, query),
  });
  api.endpoint({
    method: 'get', path: '/time-entries/:id', summary: 'One time entry', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Time entry', schema: TimeEntryDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getTime(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/time-entries', summary: 'Log time on a task of an active project', tags, auth: 'session',
    description: "The employee must be active and on the project's staff; the task active; the day today or earlier; one employee's day at most 24 hours.",
    body: TimeEntryCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Time entry', schema: TimeEntryDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createTime(req, body),
  });
  api.endpoint({
    method: 'put', path: '/time-entries/:id', summary: 'Edit unbilled time (guarded by version)', tags, auth: 'session',
    params: IdParam, body: TimeEntryUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Time entry', schema: TimeEntryDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateTime(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/time-entries/:id', summary: 'Delete unbilled time', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteTime(req, params.id),
  });
}
