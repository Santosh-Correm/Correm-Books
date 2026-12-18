import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api, unwrap } from '@/api/client';
import { toApiError } from '@/api/errors';
import type { components } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import type { ReportDef } from './catalog';

export type ProfitAndLoss = components['schemas']['ProfitAndLoss'];
export type BalanceSheet = components['schemas']['BalanceSheet'];
export type CashFlow = components['schemas']['CashFlow'];
export type TrialBalance = components['schemas']['TrialBalance'];
export type GeneralLedger = components['schemas']['GeneralLedger'];
export type AgeingReport = components['schemas']['AgeingReport'];
export type PartyBalances = components['schemas']['PartyBalances'];
export type PartyRegister = components['schemas']['PartyRegister'];
export type GstSummary = components['schemas']['GstSummary'];
export type ReportSection = ProfitAndLoss['sections'][number];
export type ReportAccountLine = ReportSection['accounts'][number];

export interface Period {
  from: string;
  to: string;
}
export interface AgeingParams {
  asOf: string;
  intervalDays: number;
  intervals: number;
}
export interface LedgerParams extends Period {
  accountId: string;
  page: number;
  pageSize: number;
}

// Query keys follow ['reports', slug, …params] (the dashboard uses the same keys, so figures are shared).
const opts = { placeholderData: keepPreviousData } as const;

export const useProfitAndLoss = (p: Period, enabled: boolean) =>
  useQuery({ queryKey: ['reports', 'profit-and-loss', p.from, p.to], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/reports/profit-and-loss', { params: { query: p }, signal })), enabled, ...opts });

export const useCashFlow = (p: Period, enabled: boolean) =>
  useQuery({ queryKey: ['reports', 'cash-flow', p.from, p.to], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/reports/cash-flow', { params: { query: p }, signal })), enabled, ...opts });

export const useBalanceSheet = (asOf: string, enabled: boolean) =>
  useQuery({ queryKey: ['reports', 'balance-sheet', asOf], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/reports/balance-sheet', { params: { query: { asOf } }, signal })), enabled, ...opts });

export const useTrialBalance = (asOf: string, enabled: boolean) =>
  useQuery({ queryKey: ['reports', 'trial-balance', asOf], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/reports/trial-balance', { params: { query: { asOf } }, signal })), enabled, ...opts });

export const useGeneralLedger = (p: LedgerParams, enabled: boolean) =>
  useQuery({
    queryKey: ['reports', 'general-ledger', 'page', p.accountId, p.from, p.to, p.page, p.pageSize],
    queryFn: async ({ signal }) => {
      const { data, error, response } = await api.GET('/api/v1/reports/general-ledger', { params: { query: p }, signal });
      if (!data) throw toApiError(response, error);
      return { ledger: data.data, meta: data.meta };
    },
    enabled,
    ...opts,
  });

export const useAgeing = (side: 'receivables' | 'payables', p: AgeingParams, enabled: boolean) =>
  useQuery({
    queryKey: ['reports', `${side}-ageing`, p.asOf, p.intervalDays, p.intervals],
    queryFn: ({ signal }) =>
      side === 'receivables'
        ? unwrap(api.GET('/api/v1/reports/receivables-ageing', { params: { query: p }, signal }))
        : unwrap(api.GET('/api/v1/reports/payables-ageing', { params: { query: p }, signal })),
    enabled,
    ...opts,
  });

export const usePartyBalances = (side: 'customer' | 'vendor', asOf: string, enabled: boolean) =>
  useQuery({
    queryKey: ['reports', `${side}-balances`, asOf],
    queryFn: ({ signal }) =>
      side === 'customer'
        ? unwrap(api.GET('/api/v1/reports/customer-balances', { params: { query: { asOf } }, signal }))
        : unwrap(api.GET('/api/v1/reports/vendor-balances', { params: { query: { asOf } }, signal })),
    enabled,
    ...opts,
  });

export const usePartyRegister = (side: 'customer' | 'vendor', p: Period, enabled: boolean) =>
  useQuery({
    queryKey: ['reports', side === 'customer' ? 'sales-by-customer' : 'purchases-by-vendor', p.from, p.to],
    queryFn: ({ signal }) =>
      side === 'customer'
        ? unwrap(api.GET('/api/v1/reports/sales-by-customer', { params: { query: p }, signal }))
        : unwrap(api.GET('/api/v1/reports/purchases-by-vendor', { params: { query: p }, signal })),
    enabled,
    ...opts,
  });

export const useGstSummary = (p: Period, enabled: boolean) =>
  useQuery({ queryKey: ['reports', 'gst-summary', p.from, p.to], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/reports/gst-summary', { params: { query: p }, signal })), enabled, ...opts });

/**
 * Same-origin CSV download of a report with the parameters on screen. A plain
 * link works because the session cookie is sent with it; the backend checks the
 * export permission (reports:export, or gst:export for the GST summary).
 */
export function csvHref(slug: ReportDef['slug'], params: Record<string, string | number | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  q.set('format', 'csv');
  return `/api/v1/reports/${slug}?${q.toString()}`;
}

/** Fiscal-year start month for presets: read only when the role may see settings (others fall back to April). */
export function useFiscalYearStartMonth(): { month: number; ready: boolean } {
  const { can } = useSession();
  const allowed = can('settings', 'view');
  const q = useQuery({ queryKey: ['settings', 'organisation'], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/settings/organisation', { signal })), staleTime: 5 * 60_000, enabled: allowed });
  return { month: q.data?.fiscalYearStartMonth ?? 4, ready: !allowed || !q.isPending || !!q.error };
}
