import type { AppliedParams } from '../use-report-params';

/** What every report body receives from the report page. */
export interface ViewProps {
  applied: AppliedParams;
  /** False while the filters are invalid or the fiscal year is still loading. */
  enabled: boolean;
  showCodes: boolean;
  organisation: string;
  title: string;
}

/** General ledger of an account for the given dates (drill-down from statements). */
export function ledgerHref(accountId: string, range: { from?: string; to: string }): string {
  const q = new URLSearchParams({ accountId });
  if (range.from) q.set('from', range.from);
  q.set('to', range.to);
  return `/reports/general-ledger?${q.toString()}`;
}
