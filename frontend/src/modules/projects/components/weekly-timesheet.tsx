import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ChevronLeft, ChevronRight } from '@/constants/icons';
import { formatDate, todayIso } from '@/utils/dates';
import { allTimeEntries, timeKeys, WEEK_ENTRY_CAP } from '../api';
import { formatMinutes } from '../lib/duration';
import { shiftWeek, weekDays, weeklyGrid, weekStart } from '../lib/week';

const day = (iso: string) => formatDate(iso, 'EEE d MMM');
const dayLong = (iso: string) => formatDate(iso, 'EEEE d MMMM yyyy');

/**
 * Weekly timesheet: staff × days of one week (Monday to Sunday) with daily and
 * weekly totals, from the logged entries. Each figure opens the matching list.
 */
export function WeeklyTimesheet({
  week,
  onWeekChange,
  projectId,
  employeeId,
  listLink,
}: {
  week: string;
  onWeekChange: (monday: string) => void;
  projectId?: string | undefined;
  employeeId?: string | undefined;
  /** URL of the list filtered to one day (and staff member). */
  listLink: (f: { from: string; to: string; employeeId?: string }) => string;
}) {
  const monday = weekStart(week);
  const days = weekDays(monday);
  const sunday = days[6] ?? monday;
  const thisWeek = weekStart(todayIso());
  const query = { from: monday, to: sunday, ...(projectId ? { projectId } : {}), ...(employeeId ? { employeeId } : {}) };
  const q = useQuery({ queryKey: timeKeys.week(query), queryFn: ({ signal }) => allTimeEntries(query, signal), placeholderData: keepPreviousData });
  const grid = q.data ? weeklyGrid(q.data.items, monday) : null;
  const range = `${formatDate(monday, 'd MMM')} – ${formatDate(sunday, 'd MMM yyyy')}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" icon={<ChevronLeft />} onClick={() => { onWeekChange(shiftWeek(monday, -1)); }}>
          Previous week
        </Button>
        <Button variant="outline" size="sm" disabled={monday === thisWeek} onClick={() => { onWeekChange(thisWeek); }}>
          This week
        </Button>
        <Button variant="outline" size="sm" onClick={() => { onWeekChange(shiftWeek(monday, 1)); }}>
          Next week <ChevronRight className="size-4" aria-hidden="true" />
        </Button>
        <h2 className="ml-1 text-base font-semibold text-foreground" aria-live="polite">
          Week of {range}
        </h2>
      </div>
      {q.data && !q.data.complete && (
        <InlineAlert tone="warning" title="Not every entry is shown">
          This week has more than {WEEK_ENTRY_CAP.toLocaleString('en-IN')} time entries; the grid shows the first {WEEK_ENTRY_CAP.toLocaleString('en-IN')}. Filter by project or staff to see all of them.
        </InlineAlert>
      )}
      <Card className="overflow-hidden">
        {q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : !grid ? (
          <div className="space-y-2 p-4" role="status" aria-label="Loading the week">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
          </div>
        ) : grid.rows.length === 0 ? (
          <EmptyState title="No time logged this week" description="Time logged in this week appears here by staff member and day." />
        ) : (
          <div className="w-full overflow-x-auto scrollbar-thin">
            <table className="w-full border-collapse text-sm" aria-busy={q.isFetching || undefined}>
              <caption className="sr-only">Hours logged in the week of {range}, by staff member and day (h:mm)</caption>
              <thead className="bg-surface-muted">
                <tr className="border-b border-border">
                  <th scope="col" className="h-10 px-4 text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">Staff</th>
                  {days.map((d) => (
                    <th key={d} scope="col" className="h-10 px-3 text-right text-xs font-semibold tracking-wide whitespace-nowrap text-muted-foreground uppercase">
                      <abbr title={dayLong(d)} className="no-underline">{day(d)}</abbr>
                    </th>
                  ))}
                  <th scope="col" className="h-10 px-4 text-right text-xs font-semibold tracking-wide text-muted-foreground uppercase">Total</th>
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((r) => (
                  <tr key={r.employeeId} className="border-b border-border">
                    <th scope="row" className="px-4 py-3 text-left font-medium text-foreground">{r.name}</th>
                    {r.minutes.map((m, i) => {
                      const d = days[i] ?? monday;
                      return (
                        <td key={d} className="px-3 py-3 text-right tabular-nums">
                          {m > 0 ? (
                            <Link to={listLink({ from: d, to: d, employeeId: r.employeeId })} className="text-accent hover:underline" aria-label={`${formatMinutes(m)} by ${r.name} on ${dayLong(d)}: show entries`}>
                              {formatMinutes(m)}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground"><span aria-hidden="true">—</span><span className="sr-only">No time</span></span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">
                      <Link to={listLink({ from: monday, to: sunday, employeeId: r.employeeId })} className="text-accent hover:underline" aria-label={`${formatMinutes(r.total)} by ${r.name} this week: show entries`}>
                        {formatMinutes(r.total)}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-surface-muted">
                <tr>
                  <th scope="row" className="px-4 py-3 text-left font-semibold text-foreground">Daily total</th>
                  {grid.dayTotals.map((m, i) => {
                    const d = days[i] ?? monday;
                    return (
                      <td key={d} className="px-3 py-3 text-right font-semibold tabular-nums">
                        {m > 0 ? (
                          <Link to={listLink({ from: d, to: d })} className="text-accent hover:underline" aria-label={`${formatMinutes(m)} on ${dayLong(d)}: show entries`}>
                            {formatMinutes(m)}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground"><span aria-hidden="true">—</span><span className="sr-only">No time</span></span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-4 py-3 text-right font-bold tabular-nums" data-testid="week-total">
                    {formatMinutes(grid.total)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
