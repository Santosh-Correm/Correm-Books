import type { ApiRouter } from '../../../common/http/endpoint.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { SettingsController } from '../controllers/settings.controller.js';
import { NumberSeriesDto, PaymentTermDto, PreferencesDto, SettingsDto } from '../dto/settings.dto.js';
import { DocumentTypeParam, LockDateBody, NumberSeriesBody, PaymentTermBody, PreferencesBody, SettingsUpdateBody } from '../validators/settings.schema.js';

const tags = ['Settings'];

/** Module 16 routes (mounted under /api/v1). */
export function registerSettingsRoutes(api: ApiRouter, c: SettingsController, events: SecurityEventService): void {
  const can = (action: 'view' | 'edit' | 'create' | 'delete') => [requirePermission(events, 'settings', action)];

  api.endpoint({
    method: 'get', path: '/settings/organisation', summary: 'Business profile and preferences', tags, auth: 'session',
    middleware: can('view'),
    success: { status: 200, description: 'Settings', schema: SettingsDto },
    errors: [401, 403], handler: (req) => c.get(req),
  });
  api.endpoint({
    method: 'put', path: '/settings/organisation', summary: 'Update business profile and preferences', tags, auth: 'session',
    description: 'Send the version you read; a concurrent change returns 409 CONCURRENT_UPDATE. GSTIN, PAN and state are checked against each other.',
    body: SettingsUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated settings', schema: SettingsDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.update(req, body),
  });
  api.endpoint({
    method: 'put', path: '/settings/lock-date', summary: 'Close or reopen the books up to a date', tags, auth: 'session',
    description: 'No transaction dated on or before the lock date can be posted, edited or voided. Requires accounting approval permission.',
    body: LockDateBody, middleware: [requirePermission(events, 'accounting', 'approve')],
    success: { status: 200, description: 'Updated settings', schema: SettingsDto },
    errors: [400, 401, 403, 409], handler: (req, { body }) => c.setLockDate(req, body),
  });
  api.endpoint({
    method: 'get', path: '/settings/number-series', summary: 'Document numbering', tags, auth: 'session',
    middleware: can('view'),
    success: { status: 200, description: 'Number series', schema: z.array(NumberSeriesDto) },
    errors: [401, 403], handler: (req) => c.listSeries(req),
  });
  api.endpoint({
    method: 'put', path: '/settings/number-series/:documentType', summary: 'Change a number series', tags, auth: 'session',
    params: DocumentTypeParam, body: NumberSeriesBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated series', schema: NumberSeriesDto },
    errors: [400, 401, 403, 404], handler: (req, { params, body }) => c.updateSeries(req, params.documentType, body),
  });
  api.endpoint({
    method: 'get', path: '/settings/payment-terms', summary: 'Payment terms', tags, auth: 'session',
    middleware: can('view'),
    success: { status: 200, description: 'Payment terms', schema: z.array(PaymentTermDto) },
    errors: [401, 403], handler: (req) => c.listTerms(req),
  });
  api.endpoint({
    method: 'post', path: '/settings/payment-terms', summary: 'Add a payment term', tags, auth: 'session',
    body: PaymentTermBody, middleware: can('edit'),
    success: { status: 201, description: 'Created', schema: PaymentTermDto },
    errors: [400, 401, 403, 409], handler: (req, { body }) => c.createTerm(req, body),
  });
  api.endpoint({
    method: 'put', path: '/settings/payment-terms/:id', summary: 'Change a payment term', tags, auth: 'session',
    params: IdParam, body: PaymentTermBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: PaymentTermDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.updateTerm(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/settings/payment-terms/:id', summary: 'Remove a payment term', tags, auth: 'session',
    params: IdParam, middleware: can('edit'),
    success: { status: 204, description: 'Removed' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteTerm(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/settings/preferences/me', summary: 'My preferences in this organisation (theme and UI preferences)', tags, auth: 'session',
    success: { status: 200, description: 'Preferences', schema: PreferencesDto },
    errors: [401], handler: (req) => c.getPreferences(req),
  });
  api.endpoint({
    method: 'put', path: '/settings/preferences/me', summary: 'Save my preferences', tags, auth: 'session',
    body: PreferencesBody,
    success: { status: 200, description: 'Saved', schema: PreferencesDto },
    errors: [400, 401], handler: (req, { body }) => c.setPreferences(req, body),
  });
}
