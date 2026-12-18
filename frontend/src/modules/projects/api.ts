import { useQuery } from '@tanstack/react-query';
import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import { toApiError } from '@/api/errors';
import type { components, paths } from '@/api/schema';
import { useSession } from '@/app/providers/session';

export type ProjectSummary = components['schemas']['ProjectSummary'];
export type Project = components['schemas']['Project'];
export type ProjectTask = components['schemas']['ProjectTask'];
export type ProjectStaffMember = components['schemas']['ProjectStaffMember'];
export type StaffOption = components['schemas']['ProjectStaffOption'];
export type ProjectBillingSummary = components['schemas']['ProjectBillingSummary'];
export type ProjectInvoiceResult = components['schemas']['ProjectInvoiceResult'];
export type TimeEntry = components['schemas']['TimeEntry'];
export type TimeEntryPageMeta = components['schemas']['TimeEntryPageMeta'];
export type BillingMethod = Project['billingMethod'];
export type BudgetType = Project['budgetType'];

type Body<P extends keyof paths, M extends 'post' | 'put'> = paths[P][M] extends { requestBody?: infer R } ? NonNullable<R> extends { content: { 'application/json': infer J } } ? J : never : never;
export type ProjectListQuery = NonNullable<paths['/api/v1/projects']['get']['parameters']['query']>;
export type ProjectCreateBody = Body<'/api/v1/projects', 'post'>;
export type ProjectUpdateBody = Body<'/api/v1/projects/{id}', 'put'>;
export type ProjectInvoiceBody = Body<'/api/v1/projects/{id}/invoice', 'post'>;
export type TaskCreateBody = Body<'/api/v1/projects/{id}/tasks', 'post'>;
export type TaskUpdateBody = Body<'/api/v1/projects/{id}/tasks/{taskId}', 'put'>;
export type StaffCreateBody = Body<'/api/v1/projects/{id}/staff', 'post'>;
export type StaffUpdateBody = Body<'/api/v1/projects/{id}/staff/{staffId}', 'put'>;
export type TimeEntryListQuery = NonNullable<paths['/api/v1/time-entries']['get']['parameters']['query']>;
export type TimeEntryCreateBody = Body<'/api/v1/time-entries', 'post'>;
export type TimeEntryUpdateBody = Body<'/api/v1/time-entries/{id}', 'put'>;

/** Zoho Books' wording for how a project is billed, with plain-language help. */
export const BILLING_METHODS: readonly { value: BillingMethod; label: string; help: string }[] = [
  { value: 'fixed_cost', label: 'Fixed cost for project', help: 'Bill an agreed price for the whole project, in one invoice or in parts. Time is still tracked, but not billed.' },
  { value: 'project_hours', label: 'Based on project hours', help: 'Bill every billable hour logged on the project at one hourly rate.' },
  { value: 'task_hours', label: 'Based on task hours', help: 'Bill the hours of each task at that task’s own hourly rate (for example design at one rate, testing at another).' },
  { value: 'staff_hours', label: 'Based on staff hours', help: 'Bill the hours of each person at that person’s own hourly rate.' },
];
export const billingMethodLabel = (m: BillingMethod) => BILLING_METHODS.find((b) => b.value === m)?.label ?? m;
export const isTimeBased = (m: BillingMethod) => m !== 'fixed_cost';

export const PROJECT_STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
] as const;

export const projectKeys = {
  all: ['projects'] as const,
  list: (q: ProjectListQuery) => ['projects', 'list', q] as const,
  one: (id: string) => ['projects', id] as const,
  summary: (id: string) => ['projects', id, 'summary'] as const,
  staffOptions: ['projects', 'staff-options'] as const,
  options: ['projects', 'options'] as const,
};
export const timeKeys = {
  all: ['time-entries'] as const,
  list: (q: TimeEntryListQuery) => ['time-entries', 'list', q] as const,
  week: (q: TimeEntryListQuery) => ['time-entries', 'week', q] as const,
};

const path = (id: string) => ({ path: { id } });

export const projectApi = {
  list: (query: ProjectListQuery, signal: AbortSignal) => unwrapPage(api.GET('/api/v1/projects', { params: { query }, signal })),
  get: (id: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/projects/{id}', { params: path(id), ...(signal ? { signal } : {}) })),
  summary: (id: string, signal: AbortSignal) => unwrap(api.GET('/api/v1/projects/{id}/summary', { params: path(id), signal })),
  create: (body: ProjectCreateBody) => unwrap(api.POST('/api/v1/projects', { body })),
  update: (id: string, body: ProjectUpdateBody) => unwrap(api.PUT('/api/v1/projects/{id}', { params: path(id), body })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/projects/{id}', { params: path(id) })),
  activate: (id: string, version: number) => unwrap(api.POST('/api/v1/projects/{id}/activate', { params: path(id), body: { version } })),
  deactivate: (id: string, version: number) => unwrap(api.POST('/api/v1/projects/{id}/deactivate', { params: path(id), body: { version } })),
  invoice: (id: string, body: ProjectInvoiceBody) => unwrap(api.POST('/api/v1/projects/{id}/invoice', { params: path(id), body })),
  addTask: (id: string, body: TaskCreateBody) => unwrap(api.POST('/api/v1/projects/{id}/tasks', { params: path(id), body })),
  updateTask: (id: string, taskId: string, body: TaskUpdateBody) => unwrap(api.PUT('/api/v1/projects/{id}/tasks/{taskId}', { params: { path: { id, taskId } }, body })),
  removeTask: (id: string, taskId: string) => unwrap(api.DELETE('/api/v1/projects/{id}/tasks/{taskId}', { params: { path: { id, taskId } } })),
  addStaff: (id: string, body: StaffCreateBody) => unwrap(api.POST('/api/v1/projects/{id}/staff', { params: path(id), body })),
  updateStaff: (id: string, staffId: string, body: StaffUpdateBody) => unwrap(api.PUT('/api/v1/projects/{id}/staff/{staffId}', { params: { path: { id, staffId } }, body })),
  removeStaff: (id: string, staffId: string) => unwrap(api.DELETE('/api/v1/projects/{id}/staff/{staffId}', { params: { path: { id, staffId } } })),
  staffOptions: (signal: AbortSignal) => unwrap(api.GET('/api/v1/projects/staff-options', { signal })),
};

export interface TimePage {
  items: TimeEntry[];
  meta: TimeEntryPageMeta;
}

export const timeApi = {
  /** One page, with minute totals of every entry matching the filters in `meta`. */
  list: async (query: TimeEntryListQuery, signal: AbortSignal): Promise<TimePage> => {
    const { data, error, response } = await api.GET('/api/v1/time-entries', { params: { query }, signal });
    if (error !== undefined) throw toApiError(response, error);
    return { items: data.data, meta: data.meta };
  },
  create: (body: TimeEntryCreateBody) => unwrap(api.POST('/api/v1/time-entries', { body })),
  update: (id: string, body: TimeEntryUpdateBody) => unwrap(api.PUT('/api/v1/time-entries/{id}', { params: path(id), body })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/time-entries/{id}', { params: path(id) })),
};

/** Most entries one weekly view reads (the server allows 200 a page). */
export const WEEK_ENTRY_CAP = 2000;

/** Every entry matching the filters, page by page, up to a cap; `complete` is false when the cap cut it short. */
export async function allTimeEntries(query: Omit<TimeEntryListQuery, 'page' | 'pageSize'>, signal: AbortSignal): Promise<{ items: TimeEntry[]; meta: TimeEntryPageMeta; complete: boolean }> {
  const first = await timeApi.list({ ...query, page: 1, pageSize: 200 }, signal);
  const items = [...first.items];
  for (let page = 2; page <= first.meta.totalPages && items.length < WEEK_ENTRY_CAP; page++) {
    const next = await timeApi.list({ ...query, page, pageSize: 200 }, signal);
    items.push(...next.items);
  }
  return { items, meta: first.meta, complete: items.length >= first.meta.total };
}

/** Active employees who can be put on projects (id, number and name only). */
export function useStaffOptions(enabled = true) {
  const { can } = useSession();
  return useQuery({ queryKey: projectKeys.staffOptions, queryFn: ({ signal }) => projectApi.staffOptions(signal), enabled: enabled && can('projects', 'view'), staleTime: 5 * 60_000 });
}

/** Active projects for pickers (first 200 by name). */
export function useActiveProjects(enabled = true) {
  return useQuery({
    queryKey: projectKeys.options,
    queryFn: ({ signal }) => projectApi.list({ status: 'active', pageSize: 200 }, signal),
    enabled,
    staleTime: 60_000,
    select: (p) => p.items,
  });
}

/** Status of the invoice that billed time, as Sales shows it. */
export const invoicePath = (invoiceId: string) => `/sales/invoices/${invoiceId}`;
