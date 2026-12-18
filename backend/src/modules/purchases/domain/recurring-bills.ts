import { addDays } from '../../../common/utils/db-values.js';
import { nextOccurrence, type Recurrence } from '../../shared/recurrence.js';

/**
 * Placeholder number of a bill made by a recurring profile: the profile number
 * and the occurrence date ("RB-00001/20261218"). Bill numbers are the vendor's
 * own invoice numbers (unique per vendor), so the user replaces this with the
 * vendor's number when reviewing the bill.
 */
export function generatedBillNumber(profileNumber: string, occurrenceDate: string): string {
  return `${profileNumber}/${occurrenceDate.replaceAll('-', '')}`;
}

/**
 * The next bill date after a schedule change or a resume: the first occurrence
 * on or after today, and after the last bill already made (missed occurrences
 * are not made up). Null when the schedule has ended.
 */
export function nextRunFrom(schedule: Recurrence, today: string, lastRunDate: string | null): string | null {
  const dayAfterLast = lastRunDate ? addDays(lastRunDate, 1) : today;
  return nextOccurrence(schedule, dayAfterLast > today ? dayAfterLast : today);
}

/** Every occurrence date that is due (on or before today), at most `limit`, from the profile's next run date on. */
export function dueOccurrences(schedule: Recurrence, nextRunDate: string | null, today: string, limit: number): string[] {
  const out: string[] = [];
  let next = nextRunDate;
  while (next !== null && next <= today && out.length < limit) {
    out.push(next);
    next = nextOccurrence(schedule, next, { strictlyAfter: true });
  }
  return out;
}
