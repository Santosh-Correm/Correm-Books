import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { asApiError } from '@/api/errors';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { projectApi, projectKeys, useStaffOptions, type Project, type ProjectStaffMember, type ProjectTask } from '../api';
import { formatMinutes } from '../lib/duration';
import { budgetHoursProblem, budgetMinutesOf, validRate } from '../lib/project-form';

function useProjectSaved(onClose: () => void) {
  const qc = useQueryClient();
  return (saved: Project, message: string) => {
    qc.setQueryData(projectKeys.one(saved.id), saved);
    void qc.invalidateQueries({ queryKey: projectKeys.all });
    notify.success(message, saved.projectName);
    onClose();
  };
}

/** Add a task to a project, or edit one (name, description, rate, billable, status). */
export function TaskDialog({ open, onOpenChange, project, task }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project; task?: ProjectTask | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <TaskForm project={project} task={task} onClose={() => { onOpenChange(false); }} />}
    </Dialog>
  );
}

function TaskForm({ project, task, onClose }: { project: Project; task: ProjectTask | undefined; onClose: () => void }) {
  const [name, setName] = useState(task?.name ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [rate, setRate] = useState(task?.ratePerHour ?? '');
  const [billable, setBillable] = useState(task?.billable ?? true);
  const [status, setStatus] = useState<'active' | 'inactive'>(task?.status ?? 'active');
  const budgeted = project.budgetType === 'hours_per_task';
  const [budget, setBudget] = useState(task?.budgetMinutes != null ? formatMinutes(task.budgetMinutes) : '');
  const [errors, setErrors] = useState<{ name?: string; rate?: string; description?: string; budget?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const done = useProjectSaved(onClose);

  const save = useMutation({
    mutationFn: () => {
      const body = { name: name.trim(), description: description.trim() || null, ratePerHour: validRate(rate), billable, ...(budgeted ? { budgetMinutes: budgetMinutesOf(budget) } : {}) };
      return task ? projectApi.updateTask(project.id, task.id, { ...body, status }) : projectApi.addTask(project.id, body);
    },
    onSuccess: (p) => { done(p, task ? 'Task updated' : 'Task added'); },
    onError: (err) => {
      const e = asApiError(err);
      if (e.code === 'DUPLICATE_RECORD') setErrors({ name: e.message });
      else if (e.rule === 'budget_task_hours_required') setErrors({ budget: e.message });
      else setFailure(e.message);
    },
  });

  const submit = () => {
    const next: typeof errors = {};
    if (!name.trim()) next.name = 'Name the task';
    else if (name.trim().length > 100) next.name = 'At most 100 characters';
    if (description.trim().length > 500) next.description = 'At most 500 characters';
    if (rate.trim() && !validRate(rate)) next.rate = 'A rate with up to 4 decimals';
    const budgetProblem = budgeted ? budgetHoursProblem(budget) : null;
    if (budgetProblem) next.budget = budgetProblem;
    setErrors(next);
    setFailure(null);
    if (Object.keys(next).length === 0) save.mutate();
  };

  return (
    <DialogContent
      title={task ? `Edit task ${task.name}` : 'Add task'}
      description={project.projectName}
      footer={
        <>
          <Button variant="secondary" disabled={save.isPending} onClick={onClose}>Cancel</Button>
          <Button loading={save.isPending} onClick={submit}>{task ? 'Save task' : 'Add task'}</Button>
        </>
      }
    >
      <form noValidate className="space-y-4" onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
        {failure && <InlineAlert tone="danger" title="Not saved">{failure}</InlineAlert>}
        <FormField label="Task name" required error={errors.name}>
          {(f) => <Input {...f} value={name} maxLength={100} autoComplete="off" onChange={(e) => { setName(e.target.value); }} />}
        </FormField>
        <FormField label="Description" error={errors.description}>
          {(f) => <Input {...f} value={description} maxLength={500} autoComplete="off" onChange={(e) => { setDescription(e.target.value); }} />}
        </FormField>
        <FormField label="Rate per hour (₹)" error={errors.rate} hint={project.billingMethod === 'task_hours' ? 'Billed for each hour of this task.' : 'Used only if the project bills task hours.'}>
          {(f) => <Input {...f} value={rate} inputMode="decimal" autoComplete="off" onChange={(e) => { setRate(e.target.value); }} />}
        </FormField>
        {budgeted && (
          <FormField label="Budget hours" error={errors.budget} hint="Hours (12) or hours and minutes (12:30). The project budgets hours per task.">
            {(f) => <Input {...f} value={budget} inputMode="decimal" autoComplete="off" onChange={(e) => { setBudget(e.target.value); }} />}
          </FormField>
        )}
        {task && (
          <FormField label="Status" hint="Time cannot be logged on an inactive task.">
            {(f) => (
              <NativeSelect {...f} value={status} onChange={(e) => { setStatus(e.target.value === 'inactive' ? 'inactive' : 'active'); }}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </NativeSelect>
            )}
          </FormField>
        )}
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Checkbox id="task-billable" checked={billable} onCheckedChange={setBillable} />
            <Label htmlFor="task-billable" className="text-sm text-foreground">Billable</Label>
          </div>
          <p className="text-xs text-muted-foreground">Applies to time logged from now on.</p>
        </div>
      </form>
    </DialogContent>
  );
}

/** Add an employee to a project, or change a staff member's rate. */
export function StaffDialog({ open, onOpenChange, project, member }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project; member?: ProjectStaffMember | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <StaffForm project={project} member={member} onClose={() => { onOpenChange(false); }} />}
    </Dialog>
  );
}

function StaffForm({ project, member, onClose }: { project: Project; member: ProjectStaffMember | undefined; onClose: () => void }) {
  const options = useStaffOptions(!member);
  const onProject = new Set(project.staff.map((s) => s.employeeId));
  const available = (options.data ?? []).filter((o) => !onProject.has(o.id));
  const [employeeId, setEmployeeId] = useState('');
  const [rate, setRate] = useState(member?.ratePerHour ?? '');
  const budgeted = project.budgetType === 'hours_per_staff';
  const [budget, setBudget] = useState(member?.budgetMinutes != null ? formatMinutes(member.budgetMinutes) : '');
  const [errors, setErrors] = useState<{ employee?: string; rate?: string; budget?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const done = useProjectSaved(onClose);

  const save = useMutation({
    mutationFn: () => {
      const body = { ratePerHour: validRate(rate), ...(budgeted ? { budgetMinutes: budgetMinutesOf(budget) } : {}) };
      return member ? projectApi.updateStaff(project.id, member.id, body) : projectApi.addStaff(project.id, { employeeId, ...body });
    },
    onSuccess: (p) => { done(p, member ? (budgeted ? 'Staff member updated' : 'Rate updated') : 'Staff member added'); },
    onError: (err) => {
      const e = asApiError(err);
      if (e.rule === 'employee_unknown' || e.rule === 'staff_duplicate') setErrors({ employee: e.message });
      else if (e.rule === 'budget_staff_hours_required') setErrors({ budget: e.message });
      else setFailure(e.message);
    },
  });

  const submit = () => {
    const next: typeof errors = {};
    if (!member && !employeeId) next.employee = 'Choose an employee';
    if (rate.trim() && !validRate(rate)) next.rate = 'A rate with up to 4 decimals';
    const budgetProblem = budgeted ? budgetHoursProblem(budget) : null;
    if (budgetProblem) next.budget = budgetProblem;
    setErrors(next);
    setFailure(null);
    if (Object.keys(next).length === 0) save.mutate();
  };

  return (
    <DialogContent
      title={member ? (budgeted ? `Rate and budget of ${member.name}` : `Rate of ${member.name}`) : 'Add staff member'}
      description={project.projectName}
      footer={
        <>
          <Button variant="secondary" disabled={save.isPending} onClick={onClose}>Cancel</Button>
          <Button loading={save.isPending} onClick={submit}>{member ? (budgeted ? 'Save' : 'Save rate') : 'Add to project'}</Button>
        </>
      }
    >
      <form noValidate className="space-y-4" onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
        {failure && <InlineAlert tone="danger" title="Not saved">{failure}</InlineAlert>}
        {!member && (
          <FormField label="Employee" required error={errors.employee ?? (options.error ? asApiError(options.error).message : undefined)} hint={options.data && available.length === 0 ? 'Every active employee is already on this project.' : undefined}>
            {(f) => (
              <NativeSelect {...f} value={employeeId} disabled={options.isPending} onChange={(e) => { setEmployeeId(e.target.value); setErrors((x) => ({ ...x, employee: undefined })); }}>
                <option value="">{options.isPending ? 'Loading employees…' : 'Select an employee'}</option>
                {available.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.employeeNumber})
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
        )}
        <FormField label="Rate per hour (₹)" error={errors.rate} hint={project.billingMethod === 'staff_hours' ? 'Billed for each hour this person logs.' : 'Used only if the project bills staff hours.'}>
          {(f) => <Input {...f} value={rate} inputMode="decimal" autoComplete="off" onChange={(e) => { setRate(e.target.value); }} />}
        </FormField>
        {budgeted && (
          <FormField label="Budget hours" error={errors.budget} hint="Hours (12) or hours and minutes (12:30). The project budgets hours per staff member.">
            {(f) => <Input {...f} value={budget} inputMode="decimal" autoComplete="off" onChange={(e) => { setBudget(e.target.value); }} />}
          </FormField>
        )}
      </form>
    </DialogContent>
  );
}
