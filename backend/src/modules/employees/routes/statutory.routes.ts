import type { ApiRouter } from '../../../common/http/endpoint.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { StatutoryController } from '../controllers/statutory.controller.js';
import { StatutoryDefaultAccountsDto, StatutorySettingsDto, StatutorySummaryDto } from '../dto/statutory.dto.js';
import { StatutorySettingsBody, StatutorySummaryQuery } from '../validators/statutory.schema.js';

const tags = ['Payroll'];
const OWN_RATES =
  'Every rate, ceiling, wage limit and professional tax slab is entered by the organisation; CORREM BOOKS has no built-in statutory rates and does not verify them. Figures calculated from these settings are not presented as statutorily compliant, and nothing is filed.';

/** Statutory payroll settings and the statutory deductions summary (Module 11, mounted under /api/v1). */
export function registerStatutoryRoutes(api: ApiRouter, c: StatutoryController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'payroll', action)];

  api.endpoint({
    method: 'get', path: '/payroll/statutory-settings', summary: 'Statutory deduction settings (PF, ESI, professional tax slabs, TDS on salary) with the accounts each choice accepts', tags, auth: 'session',
    description: `${OWN_RATES} Everything is off until switched on; version 0 means the settings were never saved.`,
    middleware: can('view'),
    success: { status: 200, description: 'Statutory settings', schema: StatutorySettingsDto },
    errors: [401, 403], handler: (req) => c.get(req),
  });
  api.endpoint({
    method: 'put', path: '/payroll/statutory-settings', summary: 'Replace the statutory deduction settings and every professional tax slab', tags, auth: 'session',
    description: `${OWN_RATES} Switching anything on needs its rates and accounts (PF, ESI, professional tax and TDS payable: other current liability accounts; employer contributions: an expense account) and confirm: true, which records who confirmed and when (422 rule statutory_confirmation_required otherwise). Professional tax slabs are listed per state from the lowest gross up and must not overlap. Draft runs calculated with an older version must be recalculated before approval.`,
    body: StatutorySettingsBody, middleware: can('edit'),
    success: { status: 200, description: 'Statutory settings', schema: StatutorySettingsDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.update(req, body),
  });
  api.endpoint({
    method: 'post', path: '/payroll/statutory-settings/default-accounts', summary: 'Create the default statutory payroll accounts that are missing and return their ids', tags, auth: 'session',
    description: 'Creates (or reuses, when they exist with the right type) plain ledger accounts "PF Payable", "ESI Payable", "Professional Tax Payable" (other current liability) and "Employer PF & ESI Contribution" (expense); TDS uses the system TDS Payable account. The settings themselves are not changed: save them to use the accounts.',
    middleware: can('edit'),
    success: { status: 200, description: 'Account ids', schema: StatutoryDefaultAccountsDto },
    errors: [401, 403, 409, 422], handler: (req) => c.defaultAccounts(req),
  });
  api.endpoint({
    method: 'get', path: '/payroll/statutory-summary', summary: 'Statutory deductions summary of approved and paid runs whose period ends in a date range, per employee', tags, auth: 'session',
    description: `PF wages, employee and employer PF and ESI, professional tax and TDS as recorded on the runs (never recalculated). ${OWN_RATES}`,
    query: StatutorySummaryQuery, middleware: can('view'),
    success: { status: 200, description: 'Summary', schema: StatutorySummaryDto },
    errors: [400, 401, 403, 422], handler: (req, { query }) => c.summary(req, query),
  });
  api.endpoint({
    method: 'get', path: '/payroll/statutory-summary/export', summary: 'Export the statutory deductions summary (CSV, one row per employee and a total)', tags, auth: 'session',
    query: StatutorySummaryQuery, middleware: can('export'),
    success: { status: 200, description: 'CSV file', contentType: 'text/csv' },
    errors: [400, 401, 403, 422], handler: (req, { query }, res) => c.exportSummary(req, query, res),
  });
}
