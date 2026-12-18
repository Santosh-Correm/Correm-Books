import { api, unwrap, unwrapEmpty, unwrapPage, type PageMeta } from '@/api/client';
import { toApiError } from '@/api/errors';
import type { components, paths } from '@/api/schema';

// ---- types (all from the OpenAPI contract) ----------------------------------------------

export type Account = components['schemas']['Account'];
export type JournalEntry = components['schemas']['JournalEntry'];
export type JournalLine = JournalEntry['lines'][number];
export type TrialBalance = components['schemas']['TrialBalance'];
export type GeneralLedger = components['schemas']['GeneralLedger'];
export type LedgerIntegrity = components['schemas']['LedgerIntegrity'];

export type AccountListQuery = NonNullable<paths['/api/v1/accounts']['get']['parameters']['query']>;
export type AccountType = NonNullable<AccountListQuery['type']>;
export type AccountSubtype = NonNullable<AccountListQuery['subtype']>;
export type AccountCreateBody = NonNullable<paths['/api/v1/accounts']['post']['requestBody']>['content']['application/json'];
export type AccountUpdateBody = NonNullable<paths['/api/v1/accounts/{id}']['put']['requestBody']>['content']['application/json'];
export type JournalListQuery = NonNullable<paths['/api/v1/journals']['get']['parameters']['query']>;
export type ManualJournalBody = NonNullable<paths['/api/v1/journals']['post']['requestBody']>['content']['application/json'];
export type ReverseJournalBody = NonNullable<paths['/api/v1/journals/{id}/reverse']['post']['requestBody']>['content']['application/json'];
export type GeneralLedgerQuery = NonNullable<paths['/api/v1/reports/general-ledger']['get']['parameters']['query']>;

// ---- labels -------------------------------------------------------------------------------

export const ACCOUNT_TYPES: readonly { value: AccountType; label: string; plural: string; normal: 'debit' | 'credit' }[] = [
  { value: 'asset', label: 'Asset', plural: 'Assets', normal: 'debit' },
  { value: 'liability', label: 'Liability', plural: 'Liabilities', normal: 'credit' },
  { value: 'equity', label: 'Equity', plural: 'Equity', normal: 'credit' },
  { value: 'income', label: 'Income', plural: 'Income', normal: 'credit' },
  { value: 'expense', label: 'Expense', plural: 'Expenses', normal: 'debit' },
];

/**
 * Account subtypes as the backend defines them (the type follows from the
 * subtype). Receivable and payable accounts are maintained by the system and
 * cannot be chosen when adding or changing an account.
 */
export const ACCOUNT_SUBTYPES: readonly { value: AccountSubtype; label: string; type: AccountType; systemOnly?: true }[] = [
  { value: 'cash', label: 'Cash', type: 'asset' },
  { value: 'bank', label: 'Bank', type: 'asset' },
  { value: 'accounts_receivable', label: 'Accounts receivable', type: 'asset', systemOnly: true },
  { value: 'other_current_asset', label: 'Other current asset', type: 'asset' },
  { value: 'stock', label: 'Stock', type: 'asset' },
  { value: 'fixed_asset', label: 'Fixed asset', type: 'asset' },
  { value: 'other_asset', label: 'Other asset', type: 'asset' },
  { value: 'accounts_payable', label: 'Accounts payable', type: 'liability', systemOnly: true },
  { value: 'other_current_liability', label: 'Other current liability', type: 'liability' },
  { value: 'credit_card', label: 'Credit card', type: 'liability' },
  { value: 'long_term_liability', label: 'Long-term liability', type: 'liability' },
  { value: 'other_liability', label: 'Other liability', type: 'liability' },
  { value: 'equity', label: 'Equity', type: 'equity' },
  { value: 'income', label: 'Income', type: 'income' },
  { value: 'other_income', label: 'Other income', type: 'income' },
  { value: 'cost_of_goods_sold', label: 'Cost of goods sold', type: 'expense' },
  { value: 'expense', label: 'Expense', type: 'expense' },
  { value: 'other_expense', label: 'Other expense', type: 'expense' },
];

const humanise = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

export function subtypeLabel(subtype: string): string {
  return ACCOUNT_SUBTYPES.find((s) => s.value === subtype)?.label ?? humanise(subtype);
}

export function typeLabel(type: string): string {
  return ACCOUNT_TYPES.find((t) => t.value === type)?.label ?? humanise(type);
}

export function typeOfSubtype(subtype: string): AccountType | undefined {
  return ACCOUNT_SUBTYPES.find((s) => s.value === subtype)?.type;
}

/** "Dr" / "Cr": the side on which the account type normally carries its balance. */
export function normalSide(type: string): 'Dr' | 'Cr' {
  return ACCOUNT_TYPES.find((t) => t.value === type)?.normal === 'debit' ? 'Dr' : 'Cr';
}

export function accountName(a: { code: string | null; name: string }): string {
  return a.code ? `${a.code} · ${a.name}` : a.name;
}

/** Modules that post to the ledger (the backend's `sourceModule` values). */
export const SOURCE_MODULES: readonly { value: string; label: string }[] = [
  { value: 'accounting', label: 'Manual journals' },
  { value: 'sales', label: 'Sales' },
  { value: 'purchases', label: 'Purchases' },
  { value: 'expenses', label: 'Expenses' },
  { value: 'banking', label: 'Banking' },
  { value: 'customers', label: 'Customer opening balances' },
  { value: 'vendors', label: 'Vendor opening balances' },
];

export const TAX_COMPONENTS: readonly { value: 'cgst' | 'sgst' | 'igst' | 'cess'; label: string }[] = [
  { value: 'cgst', label: 'CGST' },
  { value: 'sgst', label: 'SGST' },
  { value: 'igst', label: 'IGST' },
  { value: 'cess', label: 'Cess' },
];

export const MANUAL_JOURNAL = 'manual_journal';

// ---- query keys ---------------------------------------------------------------------------

export const keys = {
  accounts: ['accounts'] as const,
  accountList: (q: AccountListQuery) => ['accounts', 'list', q] as const,
  allAccounts: ['accounts', 'list', {}] as const,
  account: (id: string) => ['accounts', id] as const,
  journals: ['journals'] as const,
  journalList: (q: JournalListQuery) => ['journals', 'list', q] as const,
  journal: (id: string) => ['journals', id] as const,
  reports: ['reports'] as const,
  generalLedger: (q: GeneralLedgerQuery) => ['reports', 'general-ledger', q] as const,
  trialBalance: (asOf: string) => ['reports', 'trial-balance', asOf] as const,
  integrity: ['accounting', 'integrity'] as const,
};

// ---- calls --------------------------------------------------------------------------------

export const accountingApi = {
  listAccounts: (query: AccountListQuery, signal?: AbortSignal) => unwrap(api.GET('/api/v1/accounts', { params: { query }, signal })),
  getAccount: (id: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/accounts/{id}', { params: { path: { id } }, signal })),
  createAccount: (body: AccountCreateBody) => unwrap(api.POST('/api/v1/accounts', { body })),
  updateAccount: (id: string, body: AccountUpdateBody) => unwrap(api.PUT('/api/v1/accounts/{id}', { params: { path: { id } }, body })),
  deleteAccount: (id: string) => unwrapEmpty(api.DELETE('/api/v1/accounts/{id}', { params: { path: { id } } })),
  listJournals: (query: JournalListQuery, signal?: AbortSignal) => unwrapPage(api.GET('/api/v1/journals', { params: { query }, signal })),
  getJournal: (id: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/journals/{id}', { params: { path: { id } }, signal })),
  createJournal: (body: ManualJournalBody) => unwrap(api.POST('/api/v1/journals', { body })),
  reverseJournal: (id: string, body: ReverseJournalBody) => unwrap(api.POST('/api/v1/journals/{id}/reverse', { params: { path: { id } }, body })),
  integrity: (signal?: AbortSignal) => unwrap(api.GET('/api/v1/accounting/integrity', { signal })),
  trialBalance: (asOf: string, signal?: AbortSignal) => unwrap(api.GET('/api/v1/reports/trial-balance', { params: { query: { asOf } }, signal })),
  /** The general ledger answers `{ data: { …, lines }, meta }` (a paged report, not a plain list). */
  generalLedger: async (query: GeneralLedgerQuery, signal?: AbortSignal): Promise<{ report: GeneralLedger; meta: PageMeta }> => {
    const { data, error, response } = await api.GET('/api/v1/reports/general-ledger', { params: { query }, signal });
    if (!data) throw toApiError(response, error);
    return { report: data.data, meta: data.meta };
  },
};

/** Download link for a report as CSV (the backend checks the export permission again). */
export function csvUrl(path: '/api/v1/reports/general-ledger' | '/api/v1/reports/trial-balance', params: Record<string, string | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  q.set('format', 'csv');
  return `${path}?${q.toString()}`;
}
