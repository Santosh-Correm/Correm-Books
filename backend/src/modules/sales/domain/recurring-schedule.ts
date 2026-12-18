import { addDays } from '../../../common/utils/db-values.js';
import { nextOccurrence, type Recurrence, type RecurrenceUnit } from '../../shared/recurrence.js';

/**
 * Schedule decisions of recurring invoice profiles that need no database
 * (Module 3). The calendar arithmetic itself lives in shared/recurrence.
 */

export type ProfileStatus = 'active' | 'stopped' | 'expired';

export interface ProfileSchedule {
  unit: RecurrenceUnit;
  interval: number;
  /** 'YYYY-MM-DD' */
  start: string;
  /** 'YYYY-MM-DD' or null (never expires) */
  end: string | null;
}

/** Most occurrences one profile makes in one pass (a profile far behind catches up over several passes). */
export const MAX_OCCURRENCES_PER_PASS = 24;

export const toRecurrence = (s: ProfileSchedule): Recurrence => ({ start: s.start, unit: s.unit, interval: s.interval, end: s.end });

/**
 * The date of the next invoice counted from `today`: the first occurrence on
 * or after today, and after the last invoiced occurrence (so an occurrence is
 * never invoiced twice), or null when the schedule has ended.
 */
export function nextRunFrom(s: ProfileSchedule, today: string, lastRunDate: string | null): string | null {
  const dayAfterLast = lastRunDate ? addDays(lastRunDate, 1) : null;
  const from = dayAfterLast && dayAfterLast > today ? dayAfterLast : today;
  return nextOccurrence(toRecurrence(s), from);
}

/** The occurrence after one that was just invoiced, or null when none is left. */
export function occurrenceAfter(s: ProfileSchedule, occurrence: string): string | null {
  return nextOccurrence(toRecurrence(s), occurrence, { strictlyAfter: true });
}

/** Whether an edit changes when invoices are made. */
export function scheduleChanged(before: ProfileSchedule, after: ProfileSchedule): boolean {
  return before.unit !== after.unit || before.interval !== after.interval || before.start !== after.start || before.end !== after.end;
}

/**
 * Status once the next run date was recomputed: a profile with no occurrence
 * left expires; otherwise it keeps being stopped if it was, and is active
 * again if it had expired (e.g. its end date moved later).
 */
export function statusAfterReschedule(current: ProfileStatus, next: string | null): ProfileStatus {
  if (next === null) return 'expired';
  return current === 'stopped' ? 'stopped' : 'active';
}
