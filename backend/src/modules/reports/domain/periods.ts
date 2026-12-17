/** First day (YYYY-MM-DD) of the financial year containing `date`, for a year starting in `startMonth` (1-12; India: 4). */
export function fiscalYearStart(date: string, startMonth: number): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const fyYear = month >= startMonth ? year : year - 1;
  return `${String(fyYear).padStart(4, '0')}-${String(startMonth).padStart(2, '0')}-01`;
}

/** The day before a YYYY-MM-DD date. */
export function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export interface AgeingBucket {
  key: string;
  label: string;
  /** Inclusive range of days past due; `to` null = open-ended. `from` null = not yet due. */
  from: number | null;
  to: number | null;
}

/** Buckets "Current", "1-15", "16-30", … "> N days" (Zoho-style defaults: 4 intervals of 15 days). */
export function ageingBuckets(intervalDays: number, intervals: number): AgeingBucket[] {
  const buckets: AgeingBucket[] = [{ key: 'current', label: 'Current', from: null, to: 0 }];
  for (let i = 0; i < intervals; i++) {
    const from = i * intervalDays + 1;
    const to = (i + 1) * intervalDays;
    buckets.push({ key: `d${String(from)}_${String(to)}`, label: `${String(from)}-${String(to)} days`, from, to });
  }
  const last = intervals * intervalDays;
  buckets.push({ key: `over_${String(last)}`, label: `> ${String(last)} days`, from: last + 1, to: null });
  return buckets;
}

export function bucketOf(buckets: readonly AgeingBucket[], daysOverdue: number): AgeingBucket {
  for (const b of buckets) {
    if (b.from === null ? daysOverdue <= 0 : daysOverdue >= b.from && (b.to === null || daysOverdue <= b.to)) return b;
  }
  throw new Error(`no ageing bucket for ${String(daysOverdue)} days`);
}
