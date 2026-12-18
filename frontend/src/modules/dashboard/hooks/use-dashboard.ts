import { useQueries, useQuery } from '@tanstack/react-query';
import { addMonths, endOfMonth, format, startOfMonth } from 'date-fns';
import { api, unwrap, unwrapPage } from '@/api/client';
import type { components } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import { toIsoDate } from '@/utils/dates';
import { dec, sumAmounts } from '@/utils/money';

type PL = components['schemas']['ProfitAndLoss'];

const sectionTotal = (pl: PL | undefined, keys: string[]) => sumAmounts((pl?.sections ?? []).filter((s) => keys.includes(s.key)).map((s) => s.total));
export const revenueOf = (pl: PL | undefined) => sectionTotal(pl, ['operating_income', 'other_income']);
export const expensesOf = (pl: PL | undefined) => sectionTotal(pl, ['cost_of_goods_sold', 'operating_expense', 'other_expense']);

/**
 * Every dashboard figure comes from a backend report or list (no dashboard
 * endpoint exists yet, G-03). Queries a role may not run are simply not made.
 */
export function useDashboard(period: { from: string; to: string }, today: string) {
  const { can } = useSession();
  const reports = can('reports', 'view');
  const enabled = { reports, banking: can('banking', 'view'), sales: can('sales', 'view'), purchases: can('purchases', 'view'), audit: can('audit', 'view') };

  const receivables = useQuery({ queryKey: ['reports', 'receivables-ageing', today], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/reports/receivables-ageing', { params: { query: { asOf: today } }, signal })), enabled: reports });
  const payables = useQuery({ queryKey: ['reports', 'payables-ageing', today], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/reports/payables-ageing', { params: { query: { asOf: today } }, signal })), enabled: reports });
  const pl = useQuery({ queryKey: ['reports', 'profit-and-loss', period.from, period.to], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/reports/profit-and-loss', { params: { query: { from: period.from, to: period.to } }, signal })), enabled: reports });
  const cashFlow = useQuery({ queryKey: ['reports', 'cash-flow', period.from, period.to], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/reports/cash-flow', { params: { query: { from: period.from, to: period.to } }, signal })), enabled: reports });
  const bank = useQuery({ queryKey: ['bank-accounts'], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/bank-accounts', { signal })), enabled: enabled.banking });
  const recentInvoices = useQuery({ queryKey: ['invoices', 'recent'], queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/invoices', { params: { query: { pageSize: 5, sort: '-invoiceDate' } }, signal })), enabled: enabled.sales });
  const activity = useQuery({ queryKey: ['audit-logs', 'recent'], queryFn: ({ signal }) => unwrapPage(api.GET('/api/v1/audit-logs', { params: { query: { pageSize: 8 } }, signal })), enabled: enabled.audit });

  // Revenue vs expenses for the last six calendar months (one P&L per month).
  const now = new Date(`${today}T00:00:00`);
  const months = Array.from({ length: 6 }, (_, i) => {
    const m = addMonths(startOfMonth(now), i - 5);
    return { label: format(m, 'MMM yy'), from: toIsoDate(m), to: toIsoDate(i === 5 ? now : endOfMonth(m)) };
  });
  const monthly = useQueries({
    queries: months.map((m) => ({
      queryKey: ['reports', 'profit-and-loss', m.from, m.to],
      queryFn: ({ signal }: { signal: AbortSignal }) => unwrap(api.GET('/api/v1/reports/profit-and-loss', { params: { query: { from: m.from, to: m.to } }, signal })),
      enabled: reports,
    })),
  });
  const trend = {
    isPending: monthly.some((q) => q.isPending && reports),
    error: monthly.find((q) => q.error)?.error,
    data: monthly.every((q) => q.data) ? months.map((m, i) => ({ month: m.label, revenue: dec(revenueOf(monthly[i]?.data)).toNumber(), expenses: dec(expensesOf(monthly[i]?.data)).toNumber(), revenueText: revenueOf(monthly[i]?.data), expensesText: expensesOf(monthly[i]?.data) })) : undefined,
  };

  const all = [receivables, payables, pl, cashFlow, bank, recentInvoices, activity, ...monthly];
  return {
    enabled,
    receivables,
    payables,
    pl,
    cashFlow,
    bank,
    recentInvoices,
    activity,
    trend,
    refetchAll: () => Promise.all(all.map((q) => q.refetch())),
    isFetching: all.some((q) => q.isFetching),
    updatedAt: Math.max(...all.map((q) => q.dataUpdatedAt)),
  };
}
