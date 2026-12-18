import { describe, expect, it } from 'vitest';
import { dueOccurrences, generatedBillNumber, nextRunFrom } from '../../src/modules/purchases/domain/recurring-bills.js';

describe('recurring bills: generated bill numbers', () => {
  it('is the profile number and the occurrence date', () => {
    expect(generatedBillNumber('RB-00007', '2026-12-18')).toBe('RB-00007/20261218');
  });
});

describe('recurring bills: next bill date after a schedule change or resume', () => {
  const monthly = { start: '2026-10-31', unit: 'month' as const, interval: 1 };

  it('is the first occurrence on or after today when nothing was made yet', () => {
    expect(nextRunFrom(monthly, '2026-12-18', null)).toBe('2026-12-31');
    expect(nextRunFrom({ ...monthly, start: '2027-01-05' }, '2026-12-18', null)).toBe('2027-01-05');
  });

  it('never repeats the last occurrence made, and skips missed ones', () => {
    const weekly = { start: '2026-12-04', unit: 'week' as const, interval: 1 };
    expect(nextRunFrom(weekly, '2026-12-18', '2026-12-18')).toBe('2026-12-25');
    expect(nextRunFrom(weekly, '2026-12-18', '2026-12-04')).toBe('2026-12-18');
  });

  it('is null once the end date has passed', () => {
    expect(nextRunFrom({ ...monthly, end: '2026-12-15' }, '2026-12-18', '2026-11-30')).toBeNull();
  });
});

describe('recurring bills: due occurrences', () => {
  const weekly = { start: '2026-11-06', unit: 'week' as const, interval: 1 };

  it('lists every occurrence from the next run date up to today, capped', () => {
    expect(dueOccurrences(weekly, '2026-11-27', '2026-12-18', 24)).toEqual(['2026-11-27', '2026-12-04', '2026-12-11', '2026-12-18']);
    expect(dueOccurrences(weekly, '2026-11-27', '2026-12-18', 2)).toEqual(['2026-11-27', '2026-12-04']);
  });

  it('is empty when the next run is in the future or the profile expired', () => {
    expect(dueOccurrences(weekly, '2026-12-25', '2026-12-18', 24)).toEqual([]);
    expect(dueOccurrences(weekly, null, '2026-12-18', 24)).toEqual([]);
  });

  it('stops at the end date', () => {
    expect(dueOccurrences({ ...weekly, end: '2026-12-05' }, '2026-11-27', '2026-12-18', 24)).toEqual(['2026-11-27', '2026-12-04']);
  });
});
