import type { ApiRouter } from '../../../common/http/endpoint.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { BudgetController } from '../controllers/budget.controller.js';
import { BudgetDto, BudgetFiscalYearsDto, BudgetPrefillDto, BudgetSummaryDto, BudgetVsActualsDto } from '../dto/budget.dto.js';
import { BudgetCreateBody, BudgetListQuery, BudgetPrefillQuery, BudgetUpdateBody, BudgetVsActualsQuery } from '../validators/budget.schema.js';

const tags = ['Accounting'];

/**
 * Budgets (Module 5, mounted under /api/v1). Fixed paths (/budgets/fiscal-years,
 * /budgets/prefill) are registered before /budgets/:id.
 */
export function registerBudgetRoutes(api: ApiRouter, c: BudgetController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'accounting', action)];

  api.endpoint({
    method: 'get', path: '/budgets', summary: 'Budgets', tags, auth: 'session',
    description: 'Every budget of the organisation (optionally of one financial year) with its account count and total budgeted income, expenses, assets, liabilities and equity.',
    query: BudgetListQuery, middleware: can('view'),
    success: { status: 200, description: 'Budgets', schema: z.array(BudgetSummaryDto) },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/budgets/fiscal-years', summary: 'Financial years a budget can cover', tags, auth: 'session',
    description: 'The organisation\'s financial years from three before the current one to two after, with their labels and dates (from the financial-year start month in settings).',
    middleware: can('view'),
    success: { status: 200, description: 'Financial years', schema: BudgetFiscalYearsDto },
    errors: [401, 403], handler: (req) => c.fiscalYears(req),
  });
  api.endpoint({
    method: 'get', path: '/budgets/prefill', summary: 'Prefill a budget from last year\'s actuals', tags, auth: 'session',
    description: 'For each account and period of the given financial year, the actual net movement of the same period one year earlier, from the ledger (income, liabilities, equity: credits − debits; expenses, assets: debits − credits). An optional adjustPercent raises (or lowers) every amount by that percentage, computed with exact decimals and rounded to 2 decimals. Negative results become 0.00. Nothing is saved.',
    query: BudgetPrefillQuery, middleware: can('view'),
    success: { status: 200, description: 'Amounts per account and period', schema: BudgetPrefillDto },
    errors: [400, 401, 403, 422], handler: (req, { query }) => c.prefill(req, query),
  });
  api.endpoint({
    method: 'get', path: '/budgets/:id', summary: 'One budget with its amounts per account and period', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Budget', schema: BudgetDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/budgets/:id/vs-actuals', summary: 'Budget vs Actuals', tags, auth: 'session',
    description:
      'Per account and period: budget, actual (from the ledger: every posted entry dated in the period, reversals included), variance (actual − budget) and variance % (null when the budget is zero). ' +
      'Actual is the net movement in the period in the account\'s normal direction: income, liabilities and equity credits − debits; expenses and assets debits − credits (for balance-sheet accounts the movement, not the closing balance). ' +
      'Totals per section (income, expenses, assets, liabilities, equity) and net profit (income − expenses only) per period and for the included periods together.',
    params: IdParam, query: BudgetVsActualsQuery, middleware: can('view'),
    success: { status: 200, description: 'Budget vs Actuals', schema: BudgetVsActualsDto },
    errors: [400, 401, 403, 404], handler: (req, { params, query }) => c.vsActuals(req, params.id, query),
  });
  api.endpoint({
    method: 'post', path: '/budgets', summary: 'Create a budget', tags, auth: 'session',
    description:
      'Income and expense accounts and, optionally (Zoho Books\' "Asset, Liability and Equity accounts"), asset, liability and equity accounts of any subtype; each account once, with one amount per period (12 monthly, 4 quarterly, 2 half-yearly, 1 yearly). ' +
      'A balance-sheet amount is the planned net movement of the period in the account\'s normal direction (amounts are 0 or more). Budgets never post to the ledger.',
    body: BudgetCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Created', schema: BudgetDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/budgets/:id', summary: 'Change a budget', tags, auth: 'session',
    description: 'Lines, when sent, replace every line. Changing the period needs the lines again with one amount per new period. Inactive accounts may stay on a budget but cannot be added.',
    params: IdParam, body: BudgetUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: BudgetDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/budgets/:id', summary: 'Delete a budget', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404], handler: (req, { params }) => c.delete(req, params.id),
  });
}
