import { describe, expect, it } from 'vitest';
import { displayStatus, isEditable, isInvoiced, isReleasable } from '../../src/modules/sales/domain/delivery-challan.js';
import { nextRunFrom, occurrenceAfter, scheduleChanged, statusAfterReschedule, type ProfileSchedule } from '../../src/modules/sales/domain/recurring-schedule.js';

describe('delivery challan rules', () => {
  it('counts a challan as invoiced only while its invoice exists and is not void', () => {
    expect(isInvoiced(null)).toBe(false);
    expect(isInvoiced(undefined)).toBe(false);
    expect(isInvoiced({ status: 'draft' })).toBe(true);
    expect(isInvoiced({ status: 'paid' })).toBe(true);
    expect(isInvoiced({ status: 'void' })).toBe(false);
  });

  it('shows "invoiced" in place of open / delivered, never in place of other statuses', () => {
    expect(displayStatus('open', true)).toBe('invoiced');
    expect(displayStatus('delivered', true)).toBe('invoiced');
    expect(displayStatus('open', false)).toBe('open');
    expect(displayStatus('draft', true)).toBe('draft');
    expect(displayStatus('returned', true)).toBe('returned');
    expect(displayStatus('void', false)).toBe('void');
  });

  it('allows edits to drafts and to open / delivered challans that are not invoiced', () => {
    expect(isEditable('draft', false)).toBe(true);
    expect(isEditable('open', false)).toBe(true);
    expect(isEditable('delivered', false)).toBe(true);
    expect(isEditable('open', true)).toBe(false);
    expect(isEditable('returned', false)).toBe(false);
    expect(isEditable('void', false)).toBe(false);
  });

  it('releases (return, void, invoice) only open / delivered challans that are not invoiced', () => {
    expect(isReleasable('open', false)).toBe(true);
    expect(isReleasable('delivered', false)).toBe(true);
    expect(isReleasable('delivered', true)).toBe(false);
    expect(isReleasable('draft', false)).toBe(false);
    expect(isReleasable('returned', false)).toBe(false);
  });
});

describe('recurring invoice schedule decisions', () => {
  const monthly: ProfileSchedule = { unit: 'month', interval: 1, start: '2026-12-18', end: null };

  it('starts on the start date when it is today or later', () => {
    expect(nextRunFrom(monthly, '2026-12-18', null)).toBe('2026-12-18');
    expect(nextRunFrom({ ...monthly, start: '2027-01-05' }, '2026-12-18', null)).toBe('2027-01-05');
  });

  it('never returns an occurrence that was already invoiced, and skips missed ones from today', () => {
    // Today's occurrence ran already: the next one is a month later.
    expect(nextRunFrom(monthly, '2026-12-18', '2026-12-18')).toBe('2027-01-18');
    // Resumed months later: past occurrences are skipped.
    expect(nextRunFrom(monthly, '2027-04-02', '2027-01-18')).toBe('2027-04-18');
    // A last run later than today (dated ahead) still wins.
    expect(nextRunFrom(monthly, '2026-12-18', '2027-02-18')).toBe('2027-03-18');
  });

  it('returns null once the end date has passed, and the occurrence after one', () => {
    const ending: ProfileSchedule = { unit: 'week', interval: 1, start: '2026-12-18', end: '2026-12-31' };
    expect(occurrenceAfter(ending, '2026-12-18')).toBe('2026-12-25');
    expect(occurrenceAfter(ending, '2026-12-25')).toBeNull();
    expect(nextRunFrom(ending, '2027-01-01', null)).toBeNull();
    expect(occurrenceAfter({ unit: 'month', interval: 3, start: '2026-01-31', end: null }, '2026-01-31')).toBe('2026-04-30');
  });

  it('detects schedule changes and the status after a reschedule', () => {
    expect(scheduleChanged(monthly, { ...monthly })).toBe(false);
    expect(scheduleChanged(monthly, { ...monthly, interval: 2 })).toBe(true);
    expect(scheduleChanged(monthly, { ...monthly, end: '2027-12-31' })).toBe(true);
    expect(statusAfterReschedule('active', null)).toBe('expired');
    expect(statusAfterReschedule('stopped', '2027-01-18')).toBe('stopped');
    expect(statusAfterReschedule('expired', '2027-01-18')).toBe('active');
    expect(statusAfterReschedule('active', '2027-01-18')).toBe('active');
  });
});
