import { api, unwrap, unwrapEmpty } from '@/api/client';
import type { components, paths } from '@/api/schema';

// ---- types (all from the OpenAPI contract) ----------------------------------------------

export type Budget = components['schemas']['Budget'];
export type BudgetSummary = components['schemas']['BudgetSummary'];
export type BudgetVsActuals = components['schemas']['BudgetVsActuals'];
export type BudgetPrefill = components['schemas']['BudgetPrefill'];
export type BudgetFiscalYears = components['schemas']['BudgetFiscalYears'];
export type BudgetFiscalYear = components['schemas']['BudgetFiscalYear'];
export type BudgetPeriodRange = components['schemas']['BudgetPeriod'];
export type BudgetVarianceCell = components['schemas']['BudgetVarianceCell'];
export type BudgetComparisonRow = components['schemas']['BudgetComparisonRow'];

export type BudgetCreateBody = NonNullable<paths['/api/v1/budgets']['post']['requestBody']>['content']['application/json'];
export type BudgetUpdateBody = NonNullable<paths['/api/v1/budgets/{id}']['put']['requestBody']>['content']['application/json'];
export type BudgetListQuery = NonNullable<paths['/api/v1/budgets']['get']['parameters']['query']>;
export type BudgetPrefillQuery = paths['/api/v1/budgets/prefill']['get']['parameters']['query'];
export type BudgetPeriodKind = Budget['period'];

// ---- query keys ---------------------------------------------------------------------------

export const budgetKeys = {
  all: ['budgets'] as const,
  list: (q: BudgetListQuery) => ['budgets', 'list', q] as const,
  fiscalYears: ['budgets', 'fiscal-years'] as const,
  budget: (id: string) => ['budgets', id] as const,
  vsActuals: (id: string, through: number | undefined) => ['budgets', id, 'vs-actuals', through ?? 'all'] as const,
};

// ---- calls --------------------------------------------------------------------------------

export const budgetApi = {
  list: (query: BudgetListQuery, signal?: AbortSignal) => unwrap(api.GET('/api/v1/budgets', { params: { query }, signal })),
  fiscalYears: (signal?: AbortSignal) => unwrap(api.GET('/api/v1/budgets/fiscal-years', { signal })),
  get: (id: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/budgets/{id}', { params: { path: { id } }, signal })),
  vsActuals: (id: string, through: number | undefined, signal?: AbortSignal) =>
    unwrap(api.GET('/api/v1/budgets/{id}/vs-actuals', { params: { path: { id }, query: through === undefined ? {} : { through } }, signal })),
  prefill: (query: BudgetPrefillQuery, signal?: AbortSignal) => unwrap(api.GET('/api/v1/budgets/prefill', { params: { query }, signal })),
  create: (body: BudgetCreateBody) => unwrap(api.POST('/api/v1/budgets', { body })),
  update: (id: string, body: BudgetUpdateBody) => unwrap(api.PUT('/api/v1/budgets/{id}', { params: { path: { id } }, body })),
  delete: (id: string) => unwrapEmpty(api.DELETE('/api/v1/budgets/{id}', { params: { path: { id } } })),
};
