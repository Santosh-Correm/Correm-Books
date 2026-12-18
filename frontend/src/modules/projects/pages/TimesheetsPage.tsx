import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DateRangeFilter, TableFilter } from '@/components/data-display/data-table';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AddIcon, PendingIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { todayIso } from '@/utils/dates';
import { projectApi, timeApi, timeKeys, useStaffOptions, type TimeEntryListQuery } from '../api';
import { LogTimeDialog } from '../components/log-time-dialog';
import { TimeEntriesTable, TimeTotals } from '../components/time-entries-table';
import { TimerControl } from '../components/timer-control';
import { WeeklyTimesheet } from '../components/weekly-timesheet';
import { weekStart } from '../lib/week';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FILTERS = ['projectId', 'employeeId', 'from', 'to', 'billing', 'billable'] as const;

/** Timesheets (Zoho's Timesheet): every logged entry with filters and totals, a weekly grid, the timer and Log time. */
export default function TimesheetsPage() {
  const { can } = useSession();
  const lp = useListParams([...FILTERS, 'view', 'week']);
  const f = lp.filters;
  const view = f.view === 'weekly' ? 'weekly' : 'list';
  const projectId = f.projectId && UUID.test(f.projectId) ? f.projectId : undefined;
  const employeeId = f.employeeId && UUID.test(f.employeeId) ? f.employeeId : undefined;
  const week = f.week && DATE.test(f.week) ? weekStart(f.week) : weekStart(todayIso());
  const [logging, setLogging] = useState(false);

  const query: TimeEntryListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(projectId ? { projectId } : {}),
    ...(employeeId ? { employeeId } : {}),
    ...(f.from && DATE.test(f.from) ? { from: f.from } : {}),
    ...(f.to && DATE.test(f.to) ? { to: f.to } : {}),
    ...(f.billing === 'billed' || f.billing === 'unbilled' ? { billing: f.billing } : {}),
    ...(f.billable === 'true' || f.billable === 'false' ? { billable: f.billable } : {}),
  };
  const list = useQuery({ queryKey: timeKeys.list(query), queryFn: ({ signal }) => timeApi.list(query, signal), placeholderData: keepPreviousData, enabled: view === 'list' });
  const projects = useQuery({ queryKey: ['projects', 'filter-options'], queryFn: ({ signal }) => projectApi.list({ pageSize: 200 }, signal), staleTime: 60_000 });
  const staff = useStaffOptions();

  const projectOptions = (projects.data?.items ?? []).map((p) => ({ value: p.id, label: p.status === 'inactive' ? `${p.projectName} (inactive)` : p.projectName }));
  if (projectId && !projectOptions.some((o) => o.value === projectId)) projectOptions.unshift({ value: projectId, label: list.data?.items.find((e) => e.project.id === projectId)?.project.projectName ?? 'Selected project' });
  const staffOptions = (staff.data ?? []).map((s) => ({ value: s.id, label: s.name }));
  if (employeeId && !staffOptions.some((o) => o.value === employeeId)) staffOptions.unshift({ value: employeeId, label: list.data?.items.find((e) => e.employee.id === employeeId)?.employee.name ?? 'Selected staff member' });

  // Log time and the timer start on the filtered project when time can be logged on it.
  const presetProjectId = projectId && projects.data?.items.some((p) => p.id === projectId && p.status === 'active') ? projectId : undefined;
  const filtered = FILTERS.some((k) => !!f[k]);
  const clear = () => { lp.update(Object.fromEntries(FILTERS.map((k) => [k, undefined]))); };
  const listLink = (x: { from: string; to: string; employeeId?: string }) => {
    const p = new URLSearchParams({ view: 'list', from: x.from, to: x.to });
    const emp = x.employeeId ?? employeeId;
    if (emp) p.set('employeeId', emp);
    if (projectId) p.set('projectId', projectId);
    return `/projects/timesheets?${p.toString()}`;
  };
  const mayLog = can('projects', 'create');
  const logButton = mayLog && (
    <Button icon={<AddIcon />} onClick={() => { setLogging(true); }}>
      Log time
    </Button>
  );

  const commonFilters = (
    <>
      <TableFilter label="Project" value={projectId} onChange={(v) => { lp.update({ projectId: v }); }} options={projectOptions} />
      <TableFilter label="Staff" value={employeeId} onChange={(v) => { lp.update({ employeeId: v }); }} options={staffOptions} />
    </>
  );

  return (
    <PageContainer>
      <PageHeader
        title="Timesheets"
        description="Time logged by staff on projects. Billable time is invoiced from the project."
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: 'Timesheets' }]}
        actions={
          <>
            {mayLog && <TimerControl projectId={presetProjectId} />}
            {logButton}
          </>
        }
      />
      <Tabs value={view} onValueChange={(v) => { lp.update({ view: v === 'weekly' ? 'weekly' : undefined }, false); }}>
        <TabsList label="Timesheet views">
          <TabsTrigger value="list">List</TabsTrigger>
          <TabsTrigger value="weekly">Weekly</TabsTrigger>
        </TabsList>
        <TabsContent value="list">
          {view === 'list' && (
            <div className="space-y-4">
              <TimeTotals meta={list.data?.meta} />
              <TimeEntriesTable
                id="time-entries"
                caption="Time entries"
                page={list.data}
                isLoading={list.isPending}
                error={list.error}
                onRetry={() => void list.refetch()}
                onPageChange={(page) => { lp.update({ page }, false); }}
                onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
                toolbar={
                  <>
                    {commonFilters}
                    <DateRangeFilter from={f.from} to={f.to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />
                    <TableFilter label="Billing status" value={f.billing} onChange={(v) => { lp.update({ billing: v }); }} options={[{ value: 'billed', label: 'Billed' }, { value: 'unbilled', label: 'Not billed' }]} />
                    <TableFilter label="Billable" value={f.billable} onChange={(v) => { lp.update({ billable: v }); }} options={[{ value: 'true', label: 'Billable' }, { value: 'false', label: 'Non-billable' }]} />
                    {filtered && (
                      <Button variant="ghost" size="sm" onClick={clear}>
                        Clear filters
                      </Button>
                    )}
                  </>
                }
                empty={
                  filtered ? (
                    <EmptyState title="No time entries match" description="Try other filters or clear them." action={<Button variant="secondary" onClick={clear}>Clear filters</Button>} />
                  ) : (
                    <EmptyState
                      icon={<PendingIcon />}
                      title="No time logged yet"
                      description={mayLog ? 'Log time, or start the timer and stop it when you are done.' : 'Time logged on projects appears here.'}
                      action={logButton || (
                        <Button variant="outline" asChild>
                          <Link to="/projects">Go to projects</Link>
                        </Button>
                      )}
                    />
                  )
                }
              />
            </div>
          )}
        </TabsContent>
        <TabsContent value="weekly">
          {view === 'weekly' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                {commonFilters}
                {(projectId ?? employeeId) && (
                  <Button variant="ghost" size="sm" onClick={() => { lp.update({ projectId: undefined, employeeId: undefined }); }}>
                    Clear filters
                  </Button>
                )}
              </div>
              <WeeklyTimesheet week={week} onWeekChange={(monday) => { lp.update({ week: monday }, false); }} projectId={projectId} employeeId={employeeId} listLink={listLink} />
            </div>
          )}
        </TabsContent>
      </Tabs>
      <LogTimeDialog open={logging} onOpenChange={setLogging} preset={{ projectId: presetProjectId }} />
    </PageContainer>
  );
}
