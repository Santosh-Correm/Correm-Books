import { describe, expect, it } from 'vitest';
import { financialYear, formatDate, formatDateTime, greeting, todayIso } from '../dates';
import { hasPermission } from '../permissions';

describe('dates', () => {
  it('formats calendar dates without a time-zone shift', () => {
    expect(formatDate('2026-04-01')).toBe('01 Apr 2026');
    expect(formatDate('2027-03-31')).toBe('31 Mar 2027');
    expect(formatDate(null)).toBe('—');
    expect(formatDate('not a date')).toBe('—');
  });

  it('works out the Indian financial year', () => {
    expect(financialYear(new Date(2026, 11, 17))).toEqual({ label: 'FY 2026-27', from: '2026-04-01', to: '2027-03-31' });
    expect(financialYear(new Date(2027, 2, 31))).toEqual({ label: 'FY 2026-27', from: '2026-04-01', to: '2027-03-31' });
    expect(financialYear(new Date(2027, 3, 1))).toMatchObject({ label: 'FY 2027-28' });
    expect(financialYear(new Date(2026, 5, 1), 1)).toEqual({ label: 'FY 2026', from: '2026-01-01', to: '2026-12-31' });
  });

  it('gives today as YYYY-MM-DD and a greeting by hour', () => {
    expect(todayIso(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(greeting(new Date(2026, 0, 1, 9))).toBe('Good morning');
    expect(greeting(new Date(2026, 0, 1, 14))).toBe('Good afternoon');
    expect(greeting(new Date(2026, 0, 1, 20))).toBe('Good evening');
  });
});

describe('permissions', () => {
  it('allows only what the session grants', () => {
    const map = { sales: ['view', 'create'], reports: ['view'] };
    expect(hasPermission(map, 'sales', 'create')).toBe(true);
    expect(hasPermission(map, 'sales', 'approve')).toBe(false);
    expect(hasPermission(map, 'purchases', 'view')).toBe(false);
    expect(hasPermission(undefined, 'sales', 'view')).toBe(false);
  });
});

describe('formatDateTime', () => {
  it('shows timestamps in Indian Standard Time with a two-digit day', () => {
    expect(formatDateTime('2026-01-04T20:21:00Z')).toBe('05 Jan 2026, 1:51 AM');
    expect(formatDateTime('2026-12-17T12:21:00Z')).toBe('17 Dec 2026, 5:51 PM');
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('nonsense')).toBe('—');
  });
});
