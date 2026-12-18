import { describe, expect, it } from 'vitest';
import { describeRecurrence, nextOccurrence, occurrenceAt, occurrencesBetween } from '../../src/modules/shared/recurrence.js';

describe('recurrence schedules', () => {
  it('keeps the start day across short months without drifting', () => {
    const r = { start: '2026-01-31', unit: 'month' as const, interval: 1 };
    expect([0, 1, 2, 3, 4].map((n) => occurrenceAt(r, n))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    expect(occurrenceAt({ ...r, start: '2028-01-31' }, 1)).toBe('2028-02-29');
  });

  it('handles weeks, multi-month steps and years (29 Feb falls back to 28 Feb)', () => {
    expect(occurrenceAt({ start: '2026-12-28', unit: 'week', interval: 1 }, 1)).toBe('2027-01-04');
    expect(occurrenceAt({ start: '2026-12-28', unit: 'week', interval: 2 }, 3)).toBe('2027-02-08');
    expect(occurrenceAt({ start: '2026-11-15', unit: 'month', interval: 3 }, 1)).toBe('2027-02-15');
    expect(occurrenceAt({ start: '2028-02-29', unit: 'year', interval: 1 }, 1)).toBe('2029-02-28');
    expect(occurrenceAt({ start: '2028-02-29', unit: 'year', interval: 4 }, 1)).toBe('2032-02-29');
  });

  it('finds the next occurrence on or after a date, and respects the end date', () => {
    const r = { start: '2026-04-10', unit: 'month' as const, interval: 1, end: '2026-07-10' };
    expect(nextOccurrence(r, '2026-01-01')).toBe('2026-04-10');
    expect(nextOccurrence(r, '2026-04-10')).toBe('2026-04-10');
    expect(nextOccurrence(r, '2026-04-10', { strictlyAfter: true })).toBe('2026-05-10');
    expect(nextOccurrence(r, '2026-06-11')).toBe('2026-07-10');
    expect(nextOccurrence(r, '2026-07-11')).toBeNull();
    expect(nextOccurrence({ ...r, end: null }, '2030-12-25')).toBe('2031-01-10');
  });

  it('lists occurrences in a range, capped by a limit', () => {
    const r = { start: '2026-01-05', unit: 'week' as const, interval: 1 };
    expect(occurrencesBetween(r, '2026-01-01', '2026-01-31', 10)).toEqual(['2026-01-05', '2026-01-12', '2026-01-19', '2026-01-26']);
    expect(occurrencesBetween(r, '2026-01-01', '2026-12-31', 3)).toEqual(['2026-01-05', '2026-01-12', '2026-01-19']);
    expect(occurrencesBetween(r, '2026-02-01', '2026-01-01', 3)).toEqual([]);
  });

  it('refuses invalid schedules', () => {
    expect(() => occurrenceAt({ start: '2026-01-01', unit: 'month', interval: 0 }, 1)).toThrow();
    expect(() => occurrenceAt({ start: '2026-01-01', unit: 'month', interval: 1, end: '2025-12-31' }, 1)).toThrow();
    expect(() => occurrenceAt({ start: '2026-02-30', unit: 'month', interval: 1 }, 0)).toThrow();
  });

  it('describes schedules in words', () => {
    expect(describeRecurrence('month', 1)).toBe('Every month');
    expect(describeRecurrence('week', 2)).toBe('Every 2 weeks');
  });
});
