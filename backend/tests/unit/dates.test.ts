import { describe, expect, it } from 'vitest';
import {
  financialYearOf,
  formatCalendarDate,
  formatInstantDateIst,
  isValidIsoDate,
  toIstIsoDate,
} from '../../src/common/utils/dates.js';

describe('dates', () => {
  it('formats calendar dates as "05 Jan 2026" without time-zone shifts', () => {
    expect(formatCalendarDate('2026-01-05')).toBe('05 Jan 2026');
    expect(formatCalendarDate('2026-12-31')).toBe('31 Dec 2026');
  });

  it('rejects impossible dates', () => {
    expect(isValidIsoDate('2026-02-29')).toBe(false);
    expect(isValidIsoDate('2028-02-29')).toBe(true);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('05-01-2026')).toBe(false);
  });

  it('converts instants to the IST calendar date', () => {
    // 20:00 UTC on 4 Jan is 01:30 IST on 5 Jan.
    const instant = new Date('2026-01-04T20:00:00Z');
    expect(toIstIsoDate(instant)).toBe('2026-01-05');
    expect(formatInstantDateIst(instant)).toBe('05 Jan 2026');
  });

  it('computes the Indian financial year (April to March)', () => {
    expect(financialYearOf('2026-04-01')).toEqual({ label: '2026-27', start: '2026-04-01', end: '2027-03-31' });
    expect(financialYearOf('2027-03-31')).toEqual({ label: '2026-27', start: '2026-04-01', end: '2027-03-31' });
    expect(financialYearOf('2026-03-31').label).toBe('2025-26');
  });

  it('supports other financial year starts, including leap-year ends', () => {
    expect(financialYearOf('2026-06-15', 1)).toEqual({ label: '2026', start: '2026-01-01', end: '2026-12-31' });
    expect(financialYearOf('2027-05-01', 3)).toEqual({ label: '2027-28', start: '2027-03-01', end: '2028-02-29' });
  });
});
