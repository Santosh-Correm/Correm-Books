import { describe, expect, it } from 'vitest';
import { decimalHours, describeMinutes, entryDurationProblem, formatMinutes, parseDuration } from '../lib/duration';
import { announcedMinutes, elapsedMs, formatClock, minutesToLog, parseTimerStart, reachedLimit, TIMER_LIMIT_MS, timerStorageKey } from '../lib/timer';
import { addDaysIso, shiftWeek, weekDays, weeklyGrid, weekStart } from '../lib/week';

describe('typed durations become whole minutes', () => {
  it('reads h:mm', () => {
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration('0:05')).toBe(5);
    expect(parseDuration(' 12:20 ')).toBe(740);
    expect(parseDuration('24:00')).toBe(1440);
  });

  it('reads decimal hours, rounding half-up to the minute', () => {
    expect(parseDuration('2')).toBe(120);
    expect(parseDuration('1.5')).toBe(90);
    expect(parseDuration('1,5')).toBe(90);
    expect(parseDuration('.25')).toBe(15);
    expect(parseDuration('1.33')).toBe(80); // 79.8 minutes
    expect(parseDuration('0.01')).toBe(1); // 0.6 minutes
    expect(parseDuration('0.005')).toBe(0); // 0.3 minutes
    expect(parseDuration('0.1')).toBe(6);
    expect(parseDuration('7.75')).toBe(465);
  });

  it('reads hours and minutes written out', () => {
    expect(parseDuration('1h 30m')).toBe(90);
    expect(parseDuration('45m')).toBe(45);
    expect(parseDuration('2h')).toBe(120);
    expect(parseDuration('1 hr 15 min')).toBe(75);
    expect(parseDuration('3 hours')).toBe(180);
  });

  it('refuses what it cannot read', () => {
    for (const s of ['', ' ', 'abc', '1:75', '1:5', '-1', '1.2.3', 'h', '1:30pm']) expect(parseDuration(s)).toBeNull();
  });

  it('explains a bad entry duration (1 minute to 24 hours)', () => {
    expect(entryDurationProblem('')).toMatch(/enter the time spent/i);
    expect(entryDurationProblem('soon')).toMatch(/1:30/);
    expect(entryDurationProblem('0:00')).toMatch(/at least 1 minute/);
    expect(entryDurationProblem('24:01')).toMatch(/more than 24 hours/);
    expect(entryDurationProblem('24')).toBeNull();
    expect(entryDurationProblem('0:01')).toBeNull();
  });

  it('formats minutes as h:mm, decimal hours and words', () => {
    expect(formatMinutes(90)).toBe('1:30');
    expect(formatMinutes(5)).toBe('0:05');
    expect(formatMinutes(0)).toBe('0:00');
    expect(formatMinutes(6000)).toBe('100:00');
    expect(decimalHours(740)).toBe('12.33');
    expect(decimalHours(1)).toBe('0.02');
    expect(decimalHours(5)).toBe('0.08');
    expect(decimalHours(1001)).toBe('16.68');
    expect(decimalHours(30)).toBe('0.50');
    expect(describeMinutes(90)).toBe('1 h 30 min');
    expect(describeMinutes(45)).toBe('45 min');
    expect(describeMinutes(120)).toBe('2 h');
  });
});

describe('timer', () => {
  const now = Date.UTC(2026, 11, 18, 10, 0, 0);

  it('uses a per-user storage key', () => {
    expect(timerStorageKey('u-1')).toBe('cb.timer.u-1');
  });

  it('trusts only a sane stored start time', () => {
    expect(parseTimerStart(String(now - 5000), now)).toBe(now - 5000);
    expect(parseTimerStart(null, now)).toBeNull();
    expect(parseTimerStart('', now)).toBeNull();
    expect(parseTimerStart('abc', now)).toBeNull();
    expect(parseTimerStart('-5', now)).toBeNull();
    expect(parseTimerStart('1.5', now)).toBeNull();
    expect(parseTimerStart(String(now + 3_600_000), now)).toBeNull(); // in the future
    expect(parseTimerStart('0', now)).toBeNull();
  });

  it('rounds stopped time UP to the next whole minute, at least 1', () => {
    expect(minutesToLog(0)).toBe(1);
    expect(minutesToLog(1)).toBe(1);
    expect(minutesToLog(59_999)).toBe(1);
    expect(minutesToLog(60_000)).toBe(1);
    expect(minutesToLog(60_001)).toBe(2);
    expect(minutesToLog(59 * 60_000 + 1)).toBe(60);
    expect(minutesToLog(90 * 60_000)).toBe(90);
    expect(minutesToLog(-10)).toBe(1);
  });

  it('caps at 24 hours', () => {
    expect(elapsedMs(now - TIMER_LIMIT_MS - 5000, now)).toBe(TIMER_LIMIT_MS);
    expect(minutesToLog(TIMER_LIMIT_MS + 60_000)).toBe(1440);
    expect(reachedLimit(now - TIMER_LIMIT_MS, now)).toBe(true);
    expect(reachedLimit(now - TIMER_LIMIT_MS + 1, now)).toBe(false);
    expect(elapsedMs(now + 10, now)).toBe(0);
  });

  it('shows the running clock as hh:mm:ss and announces whole minutes', () => {
    expect(formatClock(0)).toBe('00:00:00');
    expect(formatClock(3_723_000)).toBe('01:02:03');
    expect(formatClock(3_723_999)).toBe('01:02:03');
    expect(formatClock(TIMER_LIMIT_MS)).toBe('24:00:00');
    expect(announcedMinutes(59_999)).toBe(0);
    expect(announcedMinutes(120_000)).toBe(2);
  });
});

describe('weeks (Monday to Sunday)', () => {
  it('finds the Monday of any day', () => {
    expect(weekStart('2026-12-18')).toBe('2026-12-14'); // Friday
    expect(weekStart('2026-12-14')).toBe('2026-12-14'); // Monday
    expect(weekStart('2026-12-20')).toBe('2026-12-14'); // Sunday
    expect(weekStart('2027-01-01')).toBe('2026-12-28'); // across the year
    expect(weekStart('2028-03-01')).toBe('2028-02-28'); // across a leap February
  });

  it('lists the days and moves by whole weeks', () => {
    expect(weekDays('2026-12-28')).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
    expect(shiftWeek('2026-12-14', 1)).toBe('2026-12-21');
    expect(shiftWeek('2026-12-14', -1)).toBe('2026-12-07');
    expect(addDaysIso('2026-03-29', 1)).toBe('2026-03-30');
    expect(() => weekStart('18/12/2026')).toThrow(RangeError);
  });

  it('builds the staff × day grid with daily and weekly totals', () => {
    const asha = { id: 'e2', name: 'Asha Rao' };
    const vikram = { id: 'e1', name: 'Vikram Shah' };
    const grid = weeklyGrid(
      [
        { employee: vikram, workDate: '2026-12-14', minutes: 90 },
        { employee: asha, workDate: '2026-12-14', minutes: 30 },
        { employee: vikram, workDate: '2026-12-14', minutes: 15 },
        { employee: asha, workDate: '2026-12-20', minutes: 480 },
        { employee: asha, workDate: '2026-12-21', minutes: 999 }, // next week: ignored
        { employee: vikram, workDate: '2026-12-13', minutes: 999 }, // previous week: ignored
      ],
      '2026-12-14',
    );
    expect(grid.days[0]).toBe('2026-12-14');
    expect(grid.rows.map((r) => r.name)).toEqual(['Asha Rao', 'Vikram Shah']);
    expect(grid.rows[0]).toEqual({ employeeId: 'e2', name: 'Asha Rao', minutes: [30, 0, 0, 0, 0, 0, 480], total: 510 });
    expect(grid.rows[1]).toEqual({ employeeId: 'e1', name: 'Vikram Shah', minutes: [105, 0, 0, 0, 0, 0, 0], total: 105 });
    expect(grid.dayTotals).toEqual([135, 0, 0, 0, 0, 0, 480]);
    expect(grid.total).toBe(615);
  });

  it('is empty for a week without time', () => {
    expect(weeklyGrid([], '2026-12-14')).toEqual({ days: weekDays('2026-12-14'), rows: [], dayTotals: [0, 0, 0, 0, 0, 0, 0], total: 0 });
  });
});
