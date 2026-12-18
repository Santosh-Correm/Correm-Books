import { useQuery } from '@tanstack/react-query';
import { api, unwrap, unwrapEmpty, unwrapPage } from '@/api/client';
import type { components, paths } from '@/api/schema';
import { useSession } from '@/app/providers/session';

export type Expense = components['schemas']['Expense'];
export type ExpenseSummary = components['schemas']['ExpenseSummary'];
export type ExpenseListQuery = NonNullable<paths['/api/v1/expenses']['get']['parameters']['query']>;
export type ExpenseCreateBody = NonNullable<paths['/api/v1/expenses']['post']['requestBody']>['content']['application/json'];
export type ExpenseUpdateBody = NonNullable<paths['/api/v1/expenses/{id}']['put']['requestBody']>['content']['application/json'];
export type ReimburseBody = NonNullable<paths['/api/v1/expenses/{id}/reimbursement']['post']['requestBody']>['content']['application/json'];
export type JournalEntry = components['schemas']['JournalEntry'];

export const EXPENSE_STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'approved', label: 'Approved' },
  { value: 'reimbursed', label: 'Reimbursed' },
  { value: 'void', label: 'Void' },
] as const;

export const PAID_BY = [
  { value: 'company', label: 'Company' },
  { value: 'employee', label: 'Employee' },
] as const;

/** The backend's state machine (expense.service): what each status allows. */
export const EDITABLE_STATUSES: ReadonlySet<string> = new Set(['draft', 'rejected']);
export const canSubmit = (s: string) => s === 'draft' || s === 'rejected';
export const canApprove = (s: string) => s === 'draft' || s === 'submitted';
export const canReject = (s: string) => s === 'submitted';
export const canVoid = (s: string) => s === 'approved';
export const canDeleteExpense = (s: string) => EDITABLE_STATUSES.has(s);

export const expenseKeys = {
  list: (q: ExpenseListQuery) => ['expenses', 'list', q] as const,
  one: (id: string) => ['expenses', id] as const,
  journals: (id: string) => ['expenses', id, 'journals'] as const,
};

const path = (id: string) => ({ path: { id } });

export const expenseApi = {
  list: (query: ExpenseListQuery, signal: AbortSignal) => unwrapPage(api.GET('/api/v1/expenses', { params: { query }, signal })),
  get: (id: string, signal: AbortSignal) => unwrap(api.GET('/api/v1/expenses/{id}', { params: path(id), signal })),
  create: (body: ExpenseCreateBody) => unwrap(api.POST('/api/v1/expenses', { body })),
  update: (id: string, body: ExpenseUpdateBody) => unwrap(api.PUT('/api/v1/expenses/{id}', { params: path(id), body })),
  remove: (id: string) => unwrapEmpty(api.DELETE('/api/v1/expenses/{id}', { params: path(id) })),
  submit: (id: string, version: number) => unwrap(api.POST('/api/v1/expenses/{id}/submit', { params: path(id), body: { version } })),
  approve: (id: string, version: number) => unwrap(api.POST('/api/v1/expenses/{id}/approve', { params: path(id), body: { version } })),
  reject: (id: string, version: number, reason: string) => unwrap(api.POST('/api/v1/expenses/{id}/reject', { params: path(id), body: { version, reason } })),
  /** Needs an Idempotency-Key: the caller keeps one per attempt and reuses it for a retry of the same request. */
  reimburse: (id: string, body: ReimburseBody, idempotencyKey: string) =>
    unwrap(api.POST('/api/v1/expenses/{id}/reimbursement', { params: path(id), body, headers: { 'Idempotency-Key': idempotencyKey } })),
  voidReimbursement: (id: string, reason: string) => unwrap(api.POST('/api/v1/expenses/{id}/reimbursement/void', { params: path(id), body: { reason } })),
  void: (id: string, reason: string) => unwrap(api.POST('/api/v1/expenses/{id}/void', { params: path(id), body: { reason } })),
};

/** Ledger entries of an expense and of its reimbursement(s), reversals included (GET /journals by source). */
export async function expenseJournals(id: string, signal: AbortSignal): Promise<JournalEntry[]> {
  const [own, reimb] = await Promise.all([
    unwrapPage(api.GET('/api/v1/journals', { params: { query: { sourceType: 'expense', sourceId: id, pageSize: 50 } }, signal })),
    unwrapPage(api.GET('/api/v1/journals', { params: { query: { sourceType: 'expense_reimbursement', sourceId: id, pageSize: 50 } }, signal })),
  ]);
  return [...own.items, ...reimb.items].sort((a, b) => (a.postedAt < b.postedAt ? -1 : a.postedAt > b.postedAt ? 1 : 0));
}

/** Every account of the chart, by id (names of categories and paid-through accounts). Needs accounting:view. */
export function useAccountsById() {
  const { can } = useSession();
  return useQuery({
    queryKey: ['accounts', 'lookup'],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/accounts', { signal })),
    enabled: can('accounting', 'view'),
    staleTime: 5 * 60_000,
    select: (list) => new Map(list.map((a) => [a.id, a])),
  });
}

export function accountName(a: { code: string | null; name: string } | undefined): string | undefined {
  if (!a) return undefined;
  return a.code ? `${a.code} · ${a.name}` : a.name;
}

/** Every tax rate, inactive ones included (to name the rate of a saved line). Needs gst:view. */
export function useAllTaxRates() {
  const { can } = useSession();
  return useQuery({
    queryKey: ['tax-rates', 'lookup'],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/tax-rates', { signal })),
    enabled: can('gst', 'view'),
    staleTime: 10 * 60_000,
  });
}

/** One vendor (for the preselected name, its source of supply and GST treatment). */
export function useVendor(id: string | null | undefined) {
  const { can } = useSession();
  return useQuery({
    // Own key: the vendors module caches its mapped Party shape under ['vendors', id].
    queryKey: ['expenses', 'vendor-lookup', id ?? ''],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/vendors/{id}', { params: { path: { id: id ?? '' } }, signal })),
    enabled: !!id && can('vendors', 'view'),
  });
}

export function useCustomer(id: string | null | undefined) {
  const { can } = useSession();
  return useQuery({
    queryKey: ['expenses', 'customer-lookup', id ?? ''],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/customers/{id}', { params: { path: { id: id ?? '' } }, signal })),
    enabled: !!id && can('customers', 'view'),
  });
}

/** Vendors whose GST treatment lets them charge GST (backend gst-treatment SUPPLIER_MAY_CHARGE_GST). */
export const SUPPLIER_MAY_CHARGE_GST: ReadonlySet<string> = new Set(['registered_business', 'special_economic_zone', 'deemed_export']);
