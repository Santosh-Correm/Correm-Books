import { api, unwrap, unwrapEmpty, unwrapPage, type Page } from '@/api/client';
import { toApiError } from '@/api/errors';
import type { components, paths } from '@/api/schema';

export type Employee = components['schemas']['Employee'];
export type EmployeeSummary = components['schemas']['EmployeeSummary'];
export type EmployeeListQuery = NonNullable<paths['/api/v1/employees']['get']['parameters']['query']>;
export type EmployeeCreateBody = NonNullable<paths['/api/v1/employees']['post']['requestBody']>['content']['application/json'];
export type EmployeeUpdateBody = NonNullable<paths['/api/v1/employees/{id}']['put']['requestBody']>['content']['application/json'];
export type PayComponent = components['schemas']['PayComponent'];
export type PayrollRun = components['schemas']['PayrollRun'];
export type PayrollRunSummary = components['schemas']['PayrollRunSummary'];
export type PayrollListMeta = components['schemas']['PayrollListMeta'];
export type PayrollListQuery = NonNullable<paths['/api/v1/payroll-runs']['get']['parameters']['query']>;
export type PayrollCreateBody = NonNullable<paths['/api/v1/payroll-runs']['post']['requestBody']>['content']['application/json'];
export type PayrollUpdateBody = NonNullable<paths['/api/v1/payroll-runs/{id}']['put']['requestBody']>['content']['application/json'];
export type PayrollPayBody = NonNullable<paths['/api/v1/payroll-runs/{id}/pay']['post']['requestBody']>['content']['application/json'];
export type PayrollDefaults = components['schemas']['PayrollDefaults'];
export type PayrollAccountOption = components['schemas']['PayrollAccountOption'];
export type PayrollHistoryEntry = components['schemas']['PayrollHistoryEntry'];

/** The rule shown wherever payroll is used. CORREM BOOKS never calculates or files anything statutory. */
export const MANUAL_PAYROLL_NOTICE =
  'Manual payroll: you enter every earning and deduction. CORREM BOOKS does not calculate PF, ESI, professional tax or TDS and does not file statutory returns — check the figures with your payroll adviser.';

export const EMPLOYEE_STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
] as const;

export const PAYROLL_STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'approved', label: 'Approved' },
  { value: 'paid', label: 'Paid' },
  { value: 'void', label: 'Void' },
] as const;

/** The backend's state machine (payroll.service): what each status allows. */
export const canEditRun = (s: string) => s === 'draft';
export const canApproveRun = (s: string) => s === 'draft';
export const canPayRun = (s: string) => s === 'approved';
export const canVoidRun = (s: string) => s === 'approved' || s === 'paid';

export const employeeKeys = {
  list: (q: EmployeeListQuery) => ['employees', 'list', q] as const,
  one: (id: string) => ['employees', id] as const,
  departments: ['employees', 'departments'] as const,
  history: (id: string, page: number) => ['employees', id, 'payroll-history', page] as const,
};

export const payrollKeys = {
  list: (q: PayrollListQuery) => ['payroll-runs', 'list', q] as const,
  one: (id: string) => ['payroll-runs', id] as const,
  defaults: ['payroll-runs', 'defaults'] as const,
  latest: ['payroll-runs', 'latest-posted'] as const,
};

const path = (id: string) => ({ path: { id } });

export const EMPLOYEE_EXPORT_URL = '/api/v1/employees/export';

export const employeeApi = {
  list: (query: EmployeeListQuery, signal: AbortSignal) => unwrapPage(api.GET('/api/v1/employees', { params: { query }, signal })),
  departments: (signal: AbortSignal) => unwrap(api.GET('/api/v1/employees/departments', { signal })),
  get: (id: string, signal: AbortSignal) => unwrap(api.GET('/api/v1/employees/{id}', { params: path(id), signal })),
  create: (body: EmployeeCreateBody) => unwrap(api.POST('/api/v1/employees', { body })),
  update: (id: string, body: EmployeeUpdateBody) => unwrap(api.PUT('/api/v1/employees/{id}', { params: path(id), body })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/employees/{id}', { params: path(id) })),
  activate: (id: string, version: number) => unwrap(api.POST('/api/v1/employees/{id}/activate', { params: path(id), body: { version } })),
  deactivate: (id: string, version: number) => unwrap(api.POST('/api/v1/employees/{id}/deactivate', { params: path(id), body: { version } })),
  history: (id: string, page: number, signal: AbortSignal) =>
    unwrapPage(api.GET('/api/v1/employees/{id}/payroll-history', { params: { path: { id }, query: { page, pageSize: 10 } }, signal })),
};

export const payrollApi = {
  /** The list with the totals of every matching run (void runs excluded) in `meta.totals`. */
  list: async (query: PayrollListQuery, signal: AbortSignal): Promise<Page<PayrollRunSummary> & { meta: PayrollListMeta }> => {
    const { data, error, response } = await api.GET('/api/v1/payroll-runs', { params: { query }, signal });
    if (error !== undefined) throw toApiError(response, error);
    return { items: data.data, meta: data.meta };
  },
  defaults: (signal: AbortSignal) => unwrap(api.GET('/api/v1/payroll-runs/defaults', { signal })),
  get: (id: string, signal: AbortSignal) => unwrap(api.GET('/api/v1/payroll-runs/{id}', { params: path(id), signal })),
  create: (body: PayrollCreateBody) => unwrap(api.POST('/api/v1/payroll-runs', { body })),
  update: (id: string, body: PayrollUpdateBody) => unwrap(api.PUT('/api/v1/payroll-runs/{id}', { params: path(id), body })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/payroll-runs/{id}', { params: path(id) })),
  approve: (id: string, version: number) => unwrap(api.POST('/api/v1/payroll-runs/{id}/approve', { params: path(id), body: { version } })),
  pay: (id: string, body: PayrollPayBody) => unwrap(api.POST('/api/v1/payroll-runs/{id}/pay', { params: path(id), body })),
  void: (id: string, version: number, reason: string) => unwrap(api.POST('/api/v1/payroll-runs/{id}/void', { params: path(id), body: { version, reason } })),
  /**
   * The most recent approved or paid run (by period), with its lines: what
   * "Copy from the last run" starts from. Null when there is none.
   */
  latestPosted: async (signal: AbortSignal): Promise<PayrollRun | null> => {
    const newest = async (status: 'approved' | 'paid') =>
      (await unwrapPage(api.GET('/api/v1/payroll-runs', { params: { query: { status, sort: '-periodStart', pageSize: 1 } }, signal }))).items[0];
    const [approved, paid] = await Promise.all([newest('approved'), newest('paid')]);
    const pick = !approved ? paid : !paid ? approved : approved.periodStart >= paid.periodStart ? approved : paid;
    return pick ? unwrap(api.GET('/api/v1/payroll-runs/{id}', { params: path(pick.id), signal })) : null;
  },
};

export function accountLabel(a: { code: string | null; name: string } | null | undefined): string {
  if (!a) return '—';
  return a.code ? `${a.code} · ${a.name}` : a.name;
}

export function periodLabel(start: string, end: string, format: (d: string) => string): string {
  return `${format(start)} – ${format(end)}`;
}
