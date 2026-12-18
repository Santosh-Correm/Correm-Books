import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { todayIso } from '@/utils/dates';
import { projectApi, projectKeys, timeApi, timeKeys, useActiveProjects, type TimeEntry } from '../api';
import { describeMinutes, entryDurationProblem, formatMinutes, parseDuration } from '../lib/duration';

export interface LogTimePreset {
  projectId?: string | undefined;
  minutes?: number | undefined;
  workDate?: string | undefined;
}

type Field = 'project' | 'task' | 'employee' | 'workDate' | 'duration' | 'notes';

/** Backend rules → the field they are about. */
const RULE_FIELD: Record<string, Field> = {
  project_unknown: 'project',
  project_inactive: 'project',
  task_unknown: 'task',
  task_inactive: 'task',
  employee_unknown: 'employee',
  not_project_staff: 'employee',
  future_date: 'workDate',
  daily_limit_exceeded: 'duration',
};

/**
 * Log time (Zoho's "Log Time"), or edit an unbilled entry: project, task, staff
 * member, date, time spent ("1:30" or "1.5") and notes. The time is sent as whole
 * minutes; the server checks the rest (staff on the project, 24 hours a day).
 */
export function LogTimeDialog({
  open,
  onOpenChange,
  entry,
  preset,
  description,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entry?: TimeEntry | undefined;
  preset?: LogTimePreset | undefined;
  description?: string | undefined;
  onSaved?: ((entry: TimeEntry) => void) | undefined;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <LogTimeForm entry={entry} preset={preset} description={description} onDone={(saved) => { onSaved?.(saved); onOpenChange(false); }} onCancel={() => { onOpenChange(false); }} />}
    </Dialog>
  );
}

function LogTimeForm({ entry, preset, description, onDone, onCancel }: { entry: TimeEntry | undefined; preset: LogTimePreset | undefined; description: string | undefined; onDone: (e: TimeEntry) => void; onCancel: () => void }) {
  const qc = useQueryClient();
  const { can } = useSession();
  const today = todayIso();
  const [projectId, setProjectId] = useState(entry?.project.id ?? preset?.projectId ?? '');
  const [taskId, setTaskId] = useState(entry?.task.id ?? '');
  const [employeeId, setEmployeeId] = useState(entry?.employee.id ?? '');
  const [workDate, setWorkDate] = useState(entry?.workDate ?? preset?.workDate ?? today);
  const [duration, setDuration] = useState(entry ? formatMinutes(entry.minutes) : preset?.minutes ? formatMinutes(preset.minutes) : '');
  const [notes, setNotes] = useState(entry?.notes ?? '');
  const [billable, setBillable] = useState(entry?.billable ?? true);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);

  const projects = useActiveProjects();
  const project = useQuery({ queryKey: projectKeys.one(projectId), queryFn: ({ signal }) => projectApi.get(projectId, signal), enabled: !!projectId });
  const p = project.data;
  // Active tasks and staff, plus the ones already on the entry being edited.
  const tasks = p?.tasks.filter((t) => t.status === 'active' || t.id === entry?.task.id) ?? [];
  const staff = p?.staff.filter((s) => s.employeeActive || s.employeeId === entry?.employee.id) ?? [];
  const task = tasks.find((t) => t.id === taskId);
  const projectOptions = projects.data ?? [];
  const minutes = parseDuration(duration);

  const pickProject = (id: string) => {
    setProjectId(id);
    setTaskId('');
    setEmployeeId('');
    setErrors((e) => ({ ...e, project: undefined, task: undefined, employee: undefined }));
  };
  const pickTask = (id: string) => {
    setTaskId(id);
    const t = tasks.find((x) => x.id === id);
    if (t) setBillable(t.billable);
    setErrors((e) => ({ ...e, task: undefined }));
  };

  const save = useMutation({
    mutationFn: async () => {
      const body = { projectId, taskId, employeeId, workDate, minutes: minutes ?? 0, notes: notes.trim() || null, billable: task?.billable === false ? false : billable };
      return entry ? timeApi.update(entry.id, { ...body, version: entry.version }) : timeApi.create(body);
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: timeKeys.all });
      void qc.invalidateQueries({ queryKey: projectKeys.all });
      notify.success(entry ? 'Time entry updated' : 'Time logged', `${formatMinutes(saved.minutes)} on ${saved.project.projectName} · ${saved.task.name}`);
      onDone(saved);
    },
    onError: (err) => {
      const e = asApiError(err);
      const field = e.rule ? RULE_FIELD[e.rule] : undefined;
      if (field) { setErrors((x) => ({ ...x, [field]: e.message })); setFailure(null); return; }
      if (e.code === 'CONCURRENT_UPDATE') setFailure('Someone else changed this entry while you were editing. Close this dialog and open the entry again to see their changes.');
      else if (e.code === 'INVALID_STATE_TRANSITION') setFailure(`${e.message} Billed time cannot be changed; void or delete the invoice in Sales first.`);
      else setFailure(e.message);
    },
  });

  const submit = () => {
    const next: Partial<Record<Field, string>> = {};
    if (!projectId) next.project = 'Choose the project';
    if (!taskId) next.task = 'Choose the task';
    if (!employeeId) next.employee = 'Choose who did the work';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) next.workDate = 'Enter the date of the work';
    else if (workDate > today) next.workDate = 'Time cannot be logged for a future date';
    const d = entryDurationProblem(duration);
    if (d) next.duration = d;
    if (notes.trim().length > 500) next.notes = 'At most 500 characters';
    setErrors(next);
    setFailure(null);
    if (Object.keys(next).length === 0) save.mutate();
  };

  const missingSetup = p && (tasks.length === 0 || staff.length === 0);
  return (
    <DialogContent
      title={entry ? 'Edit time entry' : 'Log time'}
      description={description ?? 'Time is recorded in whole minutes. Billable time is invoiced from the project.'}
      footer={
        <>
          <Button variant="secondary" disabled={save.isPending} onClick={onCancel}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={submit}>
            {entry ? 'Save changes' : 'Save time'}
          </Button>
        </>
      }
    >
      <form noValidate className="space-y-4" onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
        {failure && <InlineAlert tone="danger" title="Not saved">{failure}</InlineAlert>}
        <FormField label="Project" required error={errors.project ?? (project.error ? asApiError(project.error).message : undefined)}>
          {(f) => (
            <NativeSelect {...f} value={projectId} onChange={(e) => { pickProject(e.target.value); }} disabled={projects.isPending}>
              <option value="">{projects.isPending ? 'Loading projects…' : 'Select a project'}</option>
              {entry && !projectOptions.some((x) => x.id === entry.project.id) && <option value={entry.project.id}>{entry.project.projectName}</option>}
              {projectOptions.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.projectName}
                  {x.projectCode ? ` (${x.projectCode})` : ''} · {x.customer.displayName}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        {!projects.isPending && projectOptions.length === 0 && !entry && (
          <InlineAlert tone="info" title="No active projects">
            {can('projects', 'create') ? (
              <>
                <Link to="/projects/new" className="text-accent hover:underline">Create a project</Link> first, with its tasks and staff.
              </>
            ) : (
              'Ask someone who manages projects to create one.'
            )}
          </InlineAlert>
        )}
        {missingSetup && (
          <InlineAlert tone="warning" title={tasks.length === 0 ? 'This project has no active tasks' : 'This project has no active staff'}>
            Time is logged against a task by a staff member of the project.{' '}
            {can('projects', 'edit') && (
              <Link to={`/projects/${p.id}/edit`} className="text-accent hover:underline">
                Add {tasks.length === 0 ? 'tasks' : 'staff'} to {p.projectName}
              </Link>
            )}
          </InlineAlert>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Task" required error={errors.task}>
            {(f) => (
              <NativeSelect {...f} value={taskId} onChange={(e) => { pickTask(e.target.value); }} disabled={!p}>
                <option value="">{projectId && project.isPending ? 'Loading tasks…' : 'Select a task'}</option>
                {tasks.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.billable ? '' : ' (non-billable)'}
                    {t.status === 'inactive' ? ' (inactive)' : ''}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label="Staff" required error={errors.employee} hint={p ? undefined : 'The staff members of the project.'}>
            {(f) => (
              <NativeSelect {...f} value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); setErrors((x) => ({ ...x, employee: undefined })); }} disabled={!p}>
                <option value="">{projectId && project.isPending ? 'Loading staff…' : 'Select who did the work'}</option>
                {entry && p && !staff.some((s) => s.employeeId === entry.employee.id) && <option value={entry.employee.id}>{entry.employee.name}</option>}
                {staff.map((s) => (
                  <option key={s.employeeId} value={s.employeeId}>
                    {s.name}
                    {s.employeeNumber ? ` (${s.employeeNumber})` : ''}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label="Date" required error={errors.workDate}>
            {(f) => <Input {...f} type="date" max={today} value={workDate} onChange={(e) => { setWorkDate(e.target.value); setErrors((x) => ({ ...x, workDate: undefined })); }} />}
          </FormField>
          <FormField
            label="Time spent"
            required
            error={errors.duration}
            hint={minutes !== null && minutes > 0 && !entryDurationProblem(duration) ? `${describeMinutes(minutes)} (${formatMinutes(minutes)})` : 'Hours and minutes (1:30) or decimal hours (1.5).'}
          >
            {(f) => (
              <Input
                {...f}
                value={duration}
                inputMode="decimal"
                placeholder="h:mm"
                autoComplete="off"
                onChange={(e) => { setDuration(e.target.value); setErrors((x) => ({ ...x, duration: undefined })); }}
              />
            )}
          </FormField>
        </div>
        <FormField label="Notes" error={errors.notes} hint="What was done; shown on the timesheet.">
          {(f) => <Textarea {...f} value={notes} maxLength={500} rows={2} onChange={(e) => { setNotes(e.target.value); }} />}
        </FormField>
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Checkbox id="time-billable" checked={task?.billable === false ? false : billable} disabled={task?.billable === false} onCheckedChange={setBillable} />
            <Label htmlFor="time-billable" className="text-sm text-foreground">Billable</Label>
          </div>
          <p className="text-xs text-muted-foreground">
            {task?.billable === false ? 'This task is non-billable, so its time is never invoiced.' : 'Billable time is put on the customer’s invoice when the project is invoiced.'}
          </p>
        </div>
      </form>
    </DialogContent>
  );
}
