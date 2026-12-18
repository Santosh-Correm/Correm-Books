import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { RecurringBillController } from '../controllers/recurring-bill.controller.js';
import { RecurringBillDto, RecurringBillGenerationDto, RecurringBillSummaryDto } from '../dto/recurring-bill.dto.js';
import { RecurringBillCreateBody, RecurringBillListQuery, RecurringBillUpdateBody, RecurringBillVersionBody } from '../validators/recurring-bill.schema.js';

const tags = ['Purchases'];

/** Recurring bill profile routes (Module 4, mounted under /api/v1). */
export function registerRecurringBillRoutes(api: ApiRouter, c: RecurringBillController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'purchases', action)];

  api.endpoint({
    method: 'get', path: '/recurring-bills', summary: 'Recurring bill profiles (filter by status, vendor; search name or number; paginate)', tags, auth: 'session',
    query: RecurringBillListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of recurring bill profiles', schema: z.array(RecurringBillSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/recurring-bills/:id', summary: 'One recurring bill profile with its lines and the bills it made', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Recurring bill profile', schema: RecurringBillDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/recurring-bills', summary: 'Create a recurring bill profile', tags, auth: 'session',
    description:
      'The first bill is dated the start date (today or later). A bill due today is created right after the profile is saved; if that fails the profile is still saved and records why (lastError). ' +
      'Bills are numbered "<profile number>/<YYYYMMDD>": replace that with the vendor’s invoice number when reviewing the bill. ' +
      'Bills are created as Open (approved and posted), as Zoho Books does, when autoApprove is true, or as drafts when false. When autoApprove is left out it defaults to true for users with purchases:approve and to false (drafts) for everyone else; sending true without purchases:approve is refused with 403.',
    body: RecurringBillCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Recurring bill profile', schema: RecurringBillDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/recurring-bills/:id', summary: 'Edit a recurring bill profile', tags, auth: 'session',
    description: 'A schedule change (repeat, start or end date) sets the next bill date to the first occurrence on or after today and after the last bill made. The start date can only move to today or later. Bills already made do not change.',
    params: IdParam, body: RecurringBillUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Recurring bill profile', schema: RecurringBillDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/recurring-bills/:id', summary: 'Delete a recurring bill profile (bills already made are kept)', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/recurring-bills/:id/stop', summary: 'Stop an active profile (no bills are made until it is resumed)', tags, auth: 'session',
    params: IdParam, body: RecurringBillVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Stopped profile', schema: RecurringBillDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.stop(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/recurring-bills/:id/resume', summary: 'Resume a stopped profile from the first occurrence on or after today', tags, auth: 'session',
    description: 'Occurrences missed while stopped are not made up. A bill due today is created right away; with none left the profile expires. 403 when the profile approves its bills automatically and the user may not approve bills.',
    params: IdParam, body: RecurringBillVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Resumed (or expired) profile', schema: RecurringBillDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.resume(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/recurring-bills/:id/generate', summary: 'Create the bills that are due now (every occurrence not yet made, dated today or earlier)', tags, auth: 'session',
    description: 'At most 24 per call. 422 when nothing is due. A failure stops the pass and is returned in `error` (and kept on the profile); bills already made stay.',
    params: IdParam, middleware: can('create'),
    success: { status: 200, description: 'Bills created and the profile after the pass', schema: RecurringBillGenerationDto },
    errors: [401, 403, 404, 409, 422], handler: (req, { params }) => c.generate(req, params.id),
  });
}
