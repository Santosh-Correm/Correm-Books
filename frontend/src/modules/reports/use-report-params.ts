import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { todayIso } from '@/utils/dates';
import { useFiscalYearStartMonth } from './api';
import type { ReportDef } from './catalog';
import { asOfDate, fyStartOf, isAsOfPreset, isIsoDate, isPeriodPreset, periodRange, type AsOfPreset, type PeriodPreset } from './periods';
import { useReportPreferences } from './preferences';

export const DEFAULT_INTERVAL_DAYS = 15;
export const DEFAULT_INTERVALS = 4;
export const DEFAULT_LEDGER_PAGE_SIZE = 50;

/** The filters a report is currently run with (resolved from the URL). */
export interface AppliedParams {
  /** Period or "as of" preset, or "custom". */
  preset: string;
  from: string;
  to: string;
  asOf: string;
  intervalDays: number;
  intervals: number;
  accountId: string;
  page: number;
  pageSize: number;
}

/** What the filter form edits before "Run report". */
export interface Draft {
  preset: string;
  from: string;
  to: string;
  asOf: string;
  intervalDays: string;
  intervals: string;
  accountId: string;
}

const intOr = (v: string | null, fallback: number) => {
  if (v === null || !/^\d+$/.test(v)) return fallback;
  return Number(v);
};

/** Problems with a draft, or null when it can be run. */
export function draftProblem(def: ReportDef, d: Draft): string | null {
  if (def.kind === 'period' || def.kind === 'ledger') {
    if (!isIsoDate(d.from) || !isIsoDate(d.to)) return 'Enter a start and an end date.';
    if (d.from > d.to) return 'The start date must be on or before the end date.';
  } else if (!isIsoDate(d.asOf)) {
    return 'Enter the date to report as of.';
  }
  if (def.kind === 'ageing') {
    const days = /^\d+$/.test(d.intervalDays) ? Number(d.intervalDays) : NaN;
    const n = /^\d+$/.test(d.intervals) ? Number(d.intervals) : NaN;
    if (!(days >= 1 && days <= 365)) return 'The ageing interval must be between 1 and 365 days.';
    if (!(n >= 1 && n <= 12)) return 'The number of intervals must be between 1 and 12.';
  }
  return null;
}

/**
 * Report filters live in the URL (bookmarkable, shareable, back-button safe).
 * A preset is stored by name, so "This month" stays current; custom dates are
 * stored as dates. Drill-down links pass explicit dates.
 */
export function useReportParams(def: ReportDef) {
  const [sp, setSp] = useSearchParams();
  const fy = useFiscalYearStartMonth();
  const { defaultPeriod } = useReportPreferences();
  const today = todayIso();

  const applied = useMemo<AppliedParams>(() => {
    const raw = sp.get('period');
    let preset = 'custom';
    let from = '';
    let to = '';
    let asOf = '';
    if (def.kind === 'period' || def.kind === 'ledger') {
      const p: PeriodPreset = isPeriodPreset(raw) ? raw : sp.has('from') || sp.has('to') ? 'custom' : defaultPeriod;
      preset = p;
      if (p === 'custom') {
        to = sp.get('to') ?? today;
        from = sp.get('from') ?? (isIsoDate(to) ? fyStartOf(to, fy.month) : '');
      } else {
        ({ from, to } = periodRange(p, fy.month));
      }
    } else {
      const p: AsOfPreset = isAsOfPreset(raw) ? raw : sp.has('asOf') ? 'custom' : 'today';
      preset = p;
      asOf = p === 'custom' ? (sp.get('asOf') ?? today) : asOfDate(p, fy.month);
    }
    return {
      preset,
      from,
      to,
      asOf,
      intervalDays: intOr(sp.get('intervalDays'), DEFAULT_INTERVAL_DAYS),
      intervals: intOr(sp.get('intervals'), DEFAULT_INTERVALS),
      accountId: sp.get('accountId') ?? '',
      page: Math.max(1, intOr(sp.get('page'), 1)),
      pageSize: Math.min(200, Math.max(1, intOr(sp.get('pageSize'), DEFAULT_LEDGER_PAGE_SIZE))),
    };
  }, [sp, def.kind, defaultPeriod, fy.month, today]);

  const draft: Draft = {
    preset: applied.preset,
    from: applied.from,
    to: applied.to,
    asOf: applied.asOf,
    intervalDays: String(applied.intervalDays),
    intervals: String(applied.intervals),
    accountId: applied.accountId,
  };
  const problem = draftProblem(def, draft);

  const apply = useCallback(
    (d: Draft) => {
      const next = new URLSearchParams();
      if (def.kind === 'period' || def.kind === 'ledger') {
        if (d.preset === 'custom') {
          next.set('from', d.from);
          next.set('to', d.to);
        } else next.set('period', d.preset);
      } else if (d.preset === 'custom') next.set('asOf', d.asOf);
      else next.set('period', d.preset);
      if (def.kind === 'ageing') {
        if (d.intervalDays !== String(DEFAULT_INTERVAL_DAYS)) next.set('intervalDays', d.intervalDays);
        if (d.intervals !== String(DEFAULT_INTERVALS)) next.set('intervals', d.intervals);
      }
      if (def.kind === 'ledger' && d.accountId) {
        next.set('accountId', d.accountId);
        if (applied.pageSize !== DEFAULT_LEDGER_PAGE_SIZE) next.set('pageSize', String(applied.pageSize));
      }
      setSp(next);
    },
    [def.kind, setSp, applied.pageSize],
  );

  const setPage = useCallback(
    (page: number, pageSize?: number) => {
      setSp((prev) => {
        const next = new URLSearchParams(prev);
        if (page <= 1) next.delete('page');
        else next.set('page', String(page));
        if (pageSize !== undefined) {
          if (pageSize === DEFAULT_LEDGER_PAGE_SIZE) next.delete('pageSize');
          else next.set('pageSize', String(pageSize));
        }
        return next;
      });
    },
    [setSp],
  );

  return { applied, draft, problem, ready: fy.ready, fyStartMonth: fy.month, apply, setPage, urlKey: sp.toString() };
}

/** The query parameters of the report as run (used for the CSV link). */
export function csvParams(def: ReportDef, a: AppliedParams): Record<string, string | number | undefined> {
  switch (def.kind) {
    case 'period':
      return { from: a.from, to: a.to };
    case 'asOf':
      return { asOf: a.asOf };
    case 'ageing':
      return { asOf: a.asOf, intervalDays: a.intervalDays, intervals: a.intervals };
    case 'ledger':
      return { accountId: a.accountId, from: a.from, to: a.to };
  }
}
