import { describe, expect, it } from 'vitest';
import { ageingBuckets, bucketOf, dayBefore, fiscalYearStart } from '../../src/modules/reports/domain/periods.js';

describe('financial year', () => {
  it('starts in April for Indian organisations', () => {
    expect(fiscalYearStart('2026-12-17', 4)).toBe('2026-04-01');
    expect(fiscalYearStart('2027-03-31', 4)).toBe('2026-04-01');
    expect(fiscalYearStart('2027-04-01', 4)).toBe('2027-04-01');
    expect(fiscalYearStart('2026-06-30', 1)).toBe('2026-01-01');
  });

  it('dayBefore crosses month and leap-year boundaries', () => {
    expect(dayBefore('2026-04-01')).toBe('2026-03-31');
    expect(dayBefore('2028-03-01')).toBe('2028-02-29');
    expect(dayBefore('2027-01-01')).toBe('2026-12-31');
  });
});

describe('ageing buckets', () => {
  const b = ageingBuckets(15, 4);
  it('builds Current, 1-15 … 46-60 and > 60 days', () => {
    expect(b.map((x) => x.label)).toEqual(['Current', '1-15 days', '16-30 days', '31-45 days', '46-60 days', '> 60 days']);
  });
  it('places each day count in exactly one bucket', () => {
    expect(bucketOf(b, -10).key).toBe('current');
    expect(bucketOf(b, 0).key).toBe('current');
    expect(bucketOf(b, 1).key).toBe('d1_15');
    expect(bucketOf(b, 15).key).toBe('d1_15');
    expect(bucketOf(b, 16).key).toBe('d16_30');
    expect(bucketOf(b, 60).key).toBe('d46_60');
    expect(bucketOf(b, 61).key).toBe('over_60');
    expect(bucketOf(b, 4000).key).toBe('over_60');
  });
});
