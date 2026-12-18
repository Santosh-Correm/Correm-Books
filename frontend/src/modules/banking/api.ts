import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, unwrap } from '@/api/client';
import type { components, paths } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import { newIdempotencyKey } from '@/utils/ids';

export type BankAccount = components['schemas']['BankAccount'];
export type AccountKind = BankAccount['kind'];
export type StatementLine = components['schemas']['BankStatementLine'];
export type LineStatus = StatementLine['status'];
export type LedgerLine = components['schemas']['BankLedgerLine'];
export type StatementImport = components['schemas']['StatementImport'];
export type StatementImportResult = components['schemas']['StatementImportResult'];
export type BankTransfer = components['schemas']['BankTransfer'];
export type ReconciliationSummary = components['schemas']['BankReconciliationSummary'];
export type Reconciliation = components['schemas']['BankReconciliation'];
export type ReconciliationLine = Reconciliation['cleared'][number];
export type ChartAccount = components['schemas']['Account'];

type JsonBody<T> = T extends { requestBody?: { content: { 'application/json': infer B } } } ? B : never;
export type CategorizeBody = JsonBody<paths['/api/v1/bank-statement-lines/{id}/categorize']['post']>;
export type StatementImportBody = JsonBody<paths['/api/v1/bank-accounts/{accountId}/statements']['post']>;
export type StatementColumns = StatementImportBody['columns'];
export type DateFormat = StatementColumns['dateFormat'];
export type BankAccountCreateBody = JsonBody<paths['/api/v1/bank-accounts']['post']>;
export type BankDetailsBody = JsonBody<paths['/api/v1/bank-accounts/{accountId}/details']['put']>;
export type TransferBody = JsonBody<paths['/api/v1/bank-transfers']['post']>;
export type LineQuery = NonNullable<paths['/api/v1/bank-accounts/{accountId}/transactions']['get']['parameters']['query']>;
export type TransferQuery = NonNullable<paths['/api/v1/bank-transfers']['get']['parameters']['query']>;

/** Query keys. Everything under 'bank-accounts' is refreshed after a change that moves balances. */
export const bankKeys = {
  all: ['bank-accounts'] as const,
  list: (asOf: string) => ['bank-accounts', 'list', asOf] as const,
  one: (accountId: string) => ['bank-accounts', accountId] as const,
  imports: (accountId: string) => ['bank-accounts', accountId, 'statements'] as const,
  reconciliations: (accountId: string) => ['bank-accounts', accountId, 'reconciliations'] as const,
  lines: ['bank-statement-lines'] as const,
  lineList: (accountId: string, q: LineQuery) => ['bank-statement-lines', 'list', accountId, q] as const,
  suggestions: (lineId: string, windowDays: number) => ['bank-statement-lines', lineId, 'suggestions', windowDays] as const,
  reconciliation: (id: string) => ['bank-reconciliations', id] as const,
  transfers: ['bank-transfers'] as const,
  transferList: (q: TransferQuery) => ['bank-transfers', 'list', q] as const,
  transfer: (id: string) => ['bank-transfers', id] as const,
};

export const KIND_LABEL: Record<AccountKind, string> = { bank: 'Bank', credit_card: 'Credit card', cash: 'Cash' };
export const KIND_PLURAL: Record<AccountKind, string> = { bank: 'Bank accounts', credit_card: 'Credit cards', cash: 'Cash accounts' };

export const LINE_STATUS_LABEL: Record<LineStatus, string> = { uncategorized: 'Uncategorised', matched: 'Matched', categorized: 'Categorised', excluded: 'Excluded' };

export const CATEGORIZATION_LABEL: Record<string, string> = {
  account: 'Posted to an account',
  transfer: 'Transfer',
  customer_payment: 'Customer payment',
  vendor_payment: 'Vendor payment',
};

export const PAYMENT_MODES = [
  { value: 'bank_transfer', label: 'Bank transfer (NEFT / RTGS / IMPS)' },
  { value: 'upi', label: 'UPI' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'card', label: 'Card' },
  { value: 'cash', label: 'Cash' },
  { value: 'other', label: 'Other' },
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number]['value'];

/** Chart-of-accounts subtypes the backend accepts on either side of a transfer (accounting's PAYMENT_ACCOUNT_SUBTYPES). */
export const TRANSFER_SUBTYPES = ['bank', 'cash', 'credit_card', 'other_current_asset'] as const;
/** System accounts that are never a transfer side (accounting's NOT_FOR_PAYMENT_KEYS). */
export const NOT_FOR_PAYMENT_KEYS = new Set(['input_cgst', 'input_sgst', 'input_igst', 'tds_receivable', 'inventory_asset']);
/** System accounts that categorisation refuses (GST is posted by documents). */
export const GST_KEYS = new Set(['input_cgst', 'input_sgst', 'input_igst', 'output_cgst', 'output_sgst', 'output_igst']);

export function documentPath(categorization: string | null, documentId: string | null): string | undefined {
  if (!documentId) return undefined;
  if (categorization === 'transfer') return `/banking/transfers/${documentId}`;
  if (categorization === 'customer_payment') return `/sales/payments/${documentId}`;
  if (categorization === 'vendor_payment') return `/purchases/payments/${documentId}`;
  return undefined;
}

/** One bank, card or cash account (balance as of today unless `asOf`). */
export function useBankAccount(accountId: string) {
  return useQuery({
    queryKey: bankKeys.one(accountId),
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/bank-accounts/{accountId}', { params: { path: { accountId } }, signal })),
    enabled: !!accountId,
  });
}

/**
 * All bank, card and cash accounts with balances as of a date; without a date,
 * as of today (same key and call as the dashboard's bank tile, so the cache is shared).
 */
export function useBankAccounts(asOf?: string) {
  return useQuery({
    queryKey: asOf ? bankKeys.list(asOf) : bankKeys.all,
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/bank-accounts', { params: { query: asOf ? { asOf } : {} }, signal })),
    staleTime: asOf ? undefined : 60_000,
  });
}

/**
 * Every chart-of-accounts entry, for names of counter accounts and transfer
 * sides (needs accounting:view; every role with banking access has it).
 */
export function useChartAccounts() {
  const { can } = useSession();
  return useQuery({
    queryKey: ['accounts', 'banking-lookup'],
    queryFn: ({ signal }) => unwrap(api.GET('/api/v1/accounts', { signal })),
    enabled: can('accounting', 'view'),
    staleTime: 5 * 60_000,
  });
}

/** Account id → name, from the chart of accounts and the bank account list (whichever is loaded). */
export function useAccountNames(): (id: string | null | undefined) => string | undefined {
  const chart = useChartAccounts();
  const banks = useBankAccounts();
  return (id) => {
    if (!id) return undefined;
    const a = chart.data?.find((x) => x.id === id);
    if (a) return a.code ? `${a.name} (${a.code})` : a.name;
    return banks.data?.find((x) => x.accountId === id)?.name;
  };
}

/**
 * Idempotency for money-moving requests: the same key while the user retries
 * the same request (e.g. after a network failure), a new key when the request
 * changes or after a success. Never retried automatically.
 */
class IdempotentAttempt {
  private current: { key: string; fingerprint: string } | null = null;

  keyFor(request: unknown): string {
    const fingerprint = JSON.stringify(request);
    if (this.current?.fingerprint !== fingerprint) this.current = { key: newIdempotencyKey(), fingerprint };
    return this.current.key;
  }

  reset(): void {
    this.current = null;
  }
}

export function useIdempotentAttempt(): IdempotentAttempt {
  const [attempt] = useState(() => new IdempotentAttempt());
  return attempt;
}
