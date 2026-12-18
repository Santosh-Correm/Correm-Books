import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { AuditTrail } from '@/components/common/audit-trail';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AddIcon, CopyIcon, DeleteIcon, EditIcon, MoreIcon, PendingIcon, SalesIcon, VoidIcon, SuccessIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { dec, formatPercent } from '@/utils/money';
import { billingMethodLabel, invoicePath, isTimeBased, projectApi, projectKeys, timeApi, timeKeys, type Project, type ProjectBillingSummary, type ProjectStaffMember, type ProjectTask, type TimeEntryListQuery } from '../api';
import { InvoiceProjectDialog } from '../components/invoice-project-dialog';
import { LogTimeDialog } from '../components/log-time-dialog';
import { TaskDialog, StaffDialog } from '../components/task-staff-dialogs';
import { TimeEntriesTable, TimeTotals } from '../components/time-entries-table';
import { TimerControl } from '../components/timer-control';
import { decimalHours, formatMinutes } from '../lib/duration';
import { budgetTypeLabel } from '../lib/project-form';

type ProjectBudget = NonNullable<ProjectBillingSummary['budget']>;

const dash = <span className="text-muted-foreground">—</span>;
type DialogKind = 'log' | 'invoice' | 'deactivate' | 'delete' | null;

/** One project (Zoho's project page): figures from /summary, timesheet, tasks, staff, invoices and history. */
export default function ProjectDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState('timesheet');
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [deleted, setDeleted] = useState(false);
  const q = useQuery({ queryKey: projectKeys.one(id), queryFn: ({ signal }) => projectApi.get(id, signal), enabled: !deleted });
  const summary = useQuery({ queryKey: projectKeys.summary(id), queryFn: ({ signal }) => projectApi.summary(id, signal), enabled: !deleted });

  const changed = (p: Project, message: string) => {
    qc.setQueryData(projectKeys.one(p.id), p);
    void qc.invalidateQueries({ queryKey: projectKeys.all });
    notify.success(message, p.projectName);
    setDialog(null);
  };
  const failed = (err: unknown, title: string) => {
    notify.error(err, title);
    const e = asApiError(err);
    if (e.code === 'CONCURRENT_UPDATE' || e.code === 'INVALID_STATE_TRANSITION') void q.refetch();
    setDialog(null);
  };
  const activate = useMutation({ mutationFn: (p: Project) => projectApi.activate(p.id, p.version), onSuccess: (p) => { changed(p, 'Project marked as active'); }, onError: (err) => { failed(err, 'Could not mark the project as active'); } });
  const deactivate = useMutation({ mutationFn: (p: Project) => projectApi.deactivate(p.id, p.version), onSuccess: (p) => { changed(p, 'Project marked as inactive'); }, onError: (err) => { failed(err, 'Could not mark the project as inactive'); } });
  const remove = useMutation({
    mutationFn: () => projectApi.remove(id),
    onSuccess: () => {
      notify.success('Project deleted');
      setDeleted(true);
      void qc.invalidateQueries({ queryKey: projectKeys.all });
      void Promise.resolve(navigate('/projects', { replace: true })).then(() => { qc.removeQueries({ queryKey: projectKeys.one(id) }); });
    },
    onError: (err) => { failed(err, 'Could not delete the project'); },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const p = q.data;
  const s = summary.data;
  const active = p.status === 'active';
  const busy = activate.isPending || deactivate.isPending || remove.isPending;
  const mayLog = active && can('projects', 'create');
  const mayInvoice = active && can('projects', 'create') && can('sales', 'create');
  const mayEdit = can('projects', 'edit');
  const mayClone = can('projects', 'create');
  const mayDelete = can('projects', 'delete');
  const more = mayEdit || mayClone || mayDelete;

  return (
    <PageContainer>
      <PageHeader
        title={p.projectName}
        documentTitle={`${p.projectName} · Projects`}
        breadcrumbs={[{ label: 'Projects', to: '/projects' }, { label: p.projectName }]}
        status={<StatusBadge status={p.status} />}
        description={`${p.projectCode ? `${p.projectCode} · ` : ''}${p.customer.displayName} · ${billingMethodLabel(p.billingMethod)}`}
        actions={
          <>
            {mayLog && (
              <Button icon={<PendingIcon />} disabled={busy} onClick={() => { setDialog('log'); }}>
                Log time
              </Button>
            )}
            {mayInvoice && (
              <Button variant="secondary" icon={<SalesIcon />} disabled={busy} onClick={() => { setDialog('invoice'); }}>
                Create invoice
              </Button>
            )}
            {mayEdit && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`/projects/${p.id}/edit`}>Edit</Link>
              </Button>
            )}
            {more && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More project actions" disabled={busy}>
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>{p.projectName}</DropdownMenuLabel>
                  {mayClone && (
                    <DropdownMenuItem onSelect={() => { void navigate(`/projects/new?clone=${p.id}`); }}>
                      <CopyIcon aria-hidden="true" /> Clone project
                    </DropdownMenuItem>
                  )}
                  {mayEdit && active && (
                    <DropdownMenuItem onSelect={() => { setDialog('deactivate'); }}>
                      <VoidIcon aria-hidden="true" /> Mark as inactive
                    </DropdownMenuItem>
                  )}
                  {mayEdit && !active && (
                    <DropdownMenuItem onSelect={() => { activate.mutate(p); }}>
                      <SuccessIcon aria-hidden="true" /> Mark as active
                    </DropdownMenuItem>
                  )}
                  {mayDelete && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => { setDialog('delete'); }}>
                        <DeleteIcon aria-hidden="true" /> Delete
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      {!active && (
        <InlineAlert tone="info" title="This project is inactive" className="mb-6">
          Time cannot be logged on it and it cannot be invoiced.{mayEdit ? ' Mark it as active to work on it again.' : ''}
        </InlineAlert>
      )}

      <SummaryTiles project={p} summary={s} error={summary.error} onRetry={() => void summary.refetch()} />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Project sections">
          <TabsTrigger value="timesheet">Timesheet</TabsTrigger>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
          <TabsTrigger value="staff">Staff</TabsTrigger>
          <TabsTrigger value="invoices">Invoices</TabsTrigger>
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="timesheet">{tab === 'timesheet' && <ProjectTimesheet project={p} mayLog={mayLog} />}</TabsContent>
        <TabsContent value="tasks">{tab === 'tasks' && <TasksPanel project={p} summary={s} />}</TabsContent>
        <TabsContent value="staff">{tab === 'staff' && <StaffPanel project={p} summary={s} />}</TabsContent>
        <TabsContent value="invoices">{tab === 'invoices' && <InvoicesPanel summary={s} isLoading={summary.isPending} error={summary.error} onRetry={() => void summary.refetch()} />}</TabsContent>
        <TabsContent value="details">{tab === 'details' && <DetailsPanel project={p} />}</TabsContent>
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType="project" entityId={p.id} />}</TabsContent>
      </Tabs>

      <LogTimeDialog open={dialog === 'log'} onOpenChange={(o) => { if (!o) setDialog(null); }} preset={{ projectId: p.id }} />
      <InvoiceProjectDialog open={dialog === 'invoice'} onOpenChange={(o) => { if (!o) setDialog(null); }} project={p} summary={s} />
      <ConfirmDialog
        open={dialog === 'deactivate'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Mark ${p.projectName} as inactive?`}
        description="No time can be logged on an inactive project and it cannot be invoiced. Its time and invoices are kept, and you can mark it as active again at any time."
        confirmLabel="Mark as inactive"
        tone="primary"
        pending={deactivate.isPending}
        onConfirm={() => { deactivate.mutate(p); }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Delete ${p.projectName}?`}
        description="This cannot be undone. A project with logged time or invoices cannot be deleted; mark it as inactive instead."
        confirmLabel="Delete"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
    </PageContainer>
  );
}

function SummaryTiles({ project, summary, error, onRetry }: { project: Project; summary: ProjectBillingSummary | undefined; error: unknown; onRetry: () => void }) {
  if (error) return <Card className="mb-6"><ErrorState title="The project figures could not be loaded" error={error} onRetry={onRetry} /></Card>;
  const s = summary;
  const fixed = project.billingMethod === 'fixed_cost';
  const loading = <span className="text-muted-foreground">…</span>;
  return (
    <div className="mb-6 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Logged hours" value={s ? formatMinutes(s.loggedMinutes) : loading} hint={s ? `${decimalHours(s.loggedMinutes)} h · billable ${formatMinutes(s.billableMinutes)}` : undefined} />
        {fixed ? (
          <StatTile label="Project cost" value={s ? <Money value={s.fixedCostAmount} /> : loading} hint={s ? <>Left to invoice <Money value={s.remainingFixedAmount} /></> : undefined} />
        ) : (
          <StatTile
            label="Unbilled hours"
            value={s ? formatMinutes(s.unbilledMinutes) : loading}
            hint={s ? <>About <Money value={s.unbilledValue} /> before tax{s.unbilledValueComplete ? '' : ' (some time has no rate yet)'}</> : undefined}
          />
        )}
        <StatTile label="Billed hours" value={s ? (isTimeBased(project.billingMethod) ? formatMinutes(s.billedMinutes) : 'Not billed by time') : loading} hint={s && isTimeBased(project.billingMethod) ? `${decimalHours(s.billedMinutes)} h on invoices` : undefined} />
        <StatTile label="Invoiced" value={s ? <Money value={s.invoicedAmount} /> : loading} hint="Before tax, invoices that are not void" />
      </div>
      {s?.budget && <BudgetCard budget={s.budget} />}
    </div>
  );
}

/** Budget against what is used (Zoho's project budget): total, and per task or staff member for hours-per-task / per-staff budgets. */
function BudgetCard({ budget: b }: { budget: ProjectBudget }) {
  const hours = b.type !== 'amount';
  const perLine = b.type === 'hours_per_task' || b.type === 'hours_per_staff';
  const who = b.type === 'hours_per_staff' ? 'Staff member' : 'Task';
  const remaining = (minutes: number | null) => (minutes === null ? dash : minutes < 0 ? <span className="text-danger">{formatMinutes(-minutes)} over</span> : formatMinutes(minutes));
  return (
    <Card>
      <CardBody className="space-y-2 pt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <p className="font-medium text-foreground">Budget: {budgetTypeLabel(b.type)}</p>
          <p className="text-foreground-secondary">
            {hours ? (
              <>
                {formatMinutes(b.usedMinutes ?? 0)} of {formatMinutes(b.budgetMinutes ?? 0)} hours used
              </>
            ) : (
              <>
                <Money value={b.usedAmount} /> of <Money value={b.budgetAmount} /> used
              </>
            )}{' '}
            · {formatPercent(b.percent)}
          </p>
        </div>
        <Progress value={Math.min(100, dec(b.percent).toNumber())} label={`Budget used: ${formatPercent(b.percent)}`} />
        {hours ? (
          b.overBudget ? (
            <p className="text-xs font-medium text-danger">Over budget by {formatMinutes(-(b.remainingMinutes ?? 0))} hours.</p>
          ) : (
            <p className="text-xs text-muted-foreground">Remaining: {formatMinutes(b.remainingMinutes ?? 0)} hours.</p>
          )
        ) : (
          <p className={b.overBudget ? 'text-xs font-medium text-danger' : 'text-xs text-muted-foreground'}>
            {b.overBudget ? 'Over budget. ' : ''}Remaining: <Money value={b.remainingAmount} signed />.
          </p>
        )}
        {b.type === 'amount' && <p className="text-xs text-muted-foreground">Used = invoiced (before tax) plus unbilled time at current rates.</p>}
        {perLine && <p className="text-xs text-muted-foreground">The budget is the sum of the {b.type === 'hours_per_staff' ? 'staff members’' : 'tasks’'} budget hours; used is all time logged on the project.</p>}
      </CardBody>
      {perLine && (
        <Table caption={b.type === 'hours_per_staff' ? 'Budget hours per staff member' : 'Budget hours per task'}>
          <THead>
            <TR>
              <TH>{who}</TH>
              <TH numeric>Budget</TH>
              <TH numeric>Logged</TH>
              <TH numeric>Remaining</TH>
              <TH numeric>Used</TH>
            </TR>
          </THead>
          <TBody>
            {b.lines.map((l) => (
              <TR key={l.id}>
                <TD>
                  <span className="font-medium">{l.name}</span>
                  {l.overBudget && <Badge tone="danger" className="ml-2">Over budget</Badge>}
                </TD>
                <TD numeric>{l.budgetMinutes === null ? <span className="text-muted-foreground">No budget</span> : formatMinutes(l.budgetMinutes)}</TD>
                <TD numeric>{formatMinutes(l.usedMinutes)}</TD>
                <TD numeric>{remaining(l.remainingMinutes)}</TD>
                <TD numeric>{l.percent === null ? dash : formatPercent(l.percent)}</TD>
              </TR>
            ))}
          </TBody>
          <TFoot>
            <TR>
              <TH scope="row">Total</TH>
              <TD numeric>{formatMinutes(b.budgetMinutes ?? 0)}</TD>
              <TD numeric>{formatMinutes(b.usedMinutes ?? 0)}</TD>
              <TD numeric>{remaining(b.remainingMinutes)}</TD>
              <TD numeric>{formatPercent(b.percent)}</TD>
            </TR>
          </TFoot>
        </Table>
      )}
    </Card>
  );
}

function ProjectTimesheet({ project, mayLog }: { project: Project; mayLog: boolean }) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const query: TimeEntryListQuery = { projectId: project.id, page, pageSize };
  const list = useQuery({ queryKey: timeKeys.list(query), queryFn: ({ signal }) => timeApi.list(query, signal), placeholderData: keepPreviousData });
  return (
    <div className="space-y-4">
      {mayLog && <TimerControl projectId={project.id} />}
      <TimeTotals meta={list.data?.meta} />
      <TimeEntriesTable
        id="project-time"
        caption={`Time logged on ${project.projectName}`}
        page={list.data}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onPageChange={setPage}
        onPageSizeChange={(n) => { setPageSize(n); setPage(1); }}
        hideProject
        toolbar={
          <Button variant="link" size="sm" asChild>
            <Link to={`/projects/timesheets?projectId=${project.id}`}>Open in Timesheets</Link>
          </Button>
        }
        empty={<EmptyState title="No time logged yet" description={mayLog ? 'Log time or start the timer to record work on this project.' : 'Time logged on this project appears here.'} />}
      />
    </div>
  );
}

function TasksPanel({ project, summary }: { project: Project; summary: ProjectBillingSummary | undefined }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<ProjectTask | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ProjectTask | null>(null);
  const mayEdit = can('projects', 'edit');
  const remove = useMutation({
    mutationFn: (t: ProjectTask) => projectApi.removeTask(project.id, t.id),
    onSuccess: (p) => { qc.setQueryData(projectKeys.one(p.id), p); void qc.invalidateQueries({ queryKey: projectKeys.all }); notify.success('Task deleted'); setDeleting(null); },
    onError: (err) => { notify.error(err, 'Could not delete the task'); setDeleting(null); },
  });
  const byTask = new Map((summary?.tasks ?? []).map((t) => [t.taskId, t]));
  const rates = project.billingMethod === 'task_hours';
  const budgets = project.budgetType === 'hours_per_task';
  return (
    <Card>
      <CardHeader
        title="Tasks"
        description="Time is logged against a task. Time on a non-billable task is never invoiced."
        action={mayEdit ? <Button size="sm" variant="outline" icon={<AddIcon />} onClick={() => { setEditing('new'); }}>Add task</Button> : undefined}
      />
      {project.tasks.length === 0 ? (
        <EmptyState title="No tasks yet" description="Add the tasks of the project to log time on them." />
      ) : (
        <Table caption={`Tasks of ${project.projectName}`}>
          <THead>
            <TR>
              <TH>Task</TH>
              {rates && <TH numeric>Rate per hour</TH>}
              {budgets && <TH numeric>Budget hours</TH>}
              <TH>Billable</TH>
              <TH>Status</TH>
              <TH numeric>Logged</TH>
              <TH numeric>Billed</TH>
              <TH numeric>Unbilled</TH>
              {mayEdit && <TH><span className="sr-only">Actions</span></TH>}
            </TR>
          </THead>
          <TBody>
            {project.tasks.map((t) => {
              const m = byTask.get(t.id);
              return (
                <TR key={t.id}>
                  <TD>
                    <span className="font-medium">{t.name}</span>
                    {t.description && <span className="block text-xs text-muted-foreground">{t.description}</span>}
                  </TD>
                  {rates && <TD numeric>{t.ratePerHour ? <Money value={t.ratePerHour} /> : <Badge tone="warning">No rate</Badge>}</TD>}
                  {budgets && <TD numeric>{t.budgetMinutes === null ? dash : formatMinutes(t.budgetMinutes)}</TD>}
                  <TD>{t.billable ? 'Yes' : 'No'}</TD>
                  <TD><StatusBadge status={t.status} /></TD>
                  <TD numeric>{formatMinutes(t.loggedMinutes)}</TD>
                  <TD numeric>{m ? formatMinutes(m.billedMinutes) : dash}</TD>
                  <TD numeric>{m ? formatMinutes(m.unbilledMinutes) : dash}</TD>
                  {mayEdit && (
                    <TD className="text-right whitespace-nowrap">
                      <Button variant="ghost" size="icon" aria-label={`Edit task ${t.name}`} onClick={() => { setEditing(t); }}>
                        <EditIcon aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={t.loggedMinutes > 0 ? `Task ${t.name} has logged time and cannot be deleted; mark it inactive instead` : `Delete task ${t.name}`} disabled={t.loggedMinutes > 0} onClick={() => { setDeleting(t); }}>
                        <DeleteIcon aria-hidden="true" />
                      </Button>
                    </TD>
                  )}
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
      <TaskDialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} project={project} task={editing === 'new' || editing === null ? undefined : editing} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => { if (!o) setDeleting(null); }}
        title={`Delete task ${deleting?.name ?? ''}?`}
        description="The task is removed from the project. A task with logged time cannot be deleted."
        confirmLabel="Delete task"
        pending={remove.isPending}
        onConfirm={() => { if (deleting) remove.mutate(deleting); }}
      />
    </Card>
  );
}

function StaffPanel({ project, summary }: { project: Project; summary: ProjectBillingSummary | undefined }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<ProjectStaffMember | 'new' | null>(null);
  const [removing, setRemoving] = useState<ProjectStaffMember | null>(null);
  const mayEdit = can('projects', 'edit');
  const remove = useMutation({
    mutationFn: (m: ProjectStaffMember) => projectApi.removeStaff(project.id, m.id),
    onSuccess: (p) => { qc.setQueryData(projectKeys.one(p.id), p); void qc.invalidateQueries({ queryKey: projectKeys.all }); notify.success('Removed from the project staff'); setRemoving(null); },
    onError: (err) => { notify.error(err, 'Could not remove the staff member'); setRemoving(null); },
  });
  const byEmployee = new Map((summary?.staff ?? []).map((m) => [m.employeeId, m]));
  const rates = project.billingMethod === 'staff_hours';
  const budgets = project.budgetType === 'hours_per_staff';
  return (
    <Card>
      <CardHeader
        title="Staff"
        description="Employees who log time on the project."
        action={mayEdit ? <Button size="sm" variant="outline" icon={<AddIcon />} onClick={() => { setEditing('new'); }}>Add staff</Button> : undefined}
      />
      {project.staff.length === 0 ? (
        <EmptyState title="No staff yet" description="Add the employees who work on the project." />
      ) : (
        <Table caption={`Staff of ${project.projectName}`}>
          <THead>
            <TR>
              <TH>Staff member</TH>
              {rates && <TH numeric>Rate per hour</TH>}
              {budgets && <TH numeric>Budget hours</TH>}
              <TH numeric>Logged</TH>
              <TH numeric>Billed</TH>
              <TH numeric>Unbilled</TH>
              {mayEdit && <TH><span className="sr-only">Actions</span></TH>}
            </TR>
          </THead>
          <TBody>
            {project.staff.map((m) => {
              const t = byEmployee.get(m.employeeId);
              return (
                <TR key={m.id}>
                  <TD>
                    <span className="font-medium">{m.name}</span>
                    {m.employeeNumber && <span className="ml-1 text-xs text-muted-foreground">({m.employeeNumber})</span>}
                    {!m.employeeActive && <span className="block text-xs text-warning">No longer an active employee</span>}
                  </TD>
                  {rates && <TD numeric>{m.ratePerHour ? <Money value={m.ratePerHour} /> : <Badge tone="warning">No rate</Badge>}</TD>}
                  {budgets && <TD numeric>{m.budgetMinutes === null ? dash : formatMinutes(m.budgetMinutes)}</TD>}
                  <TD numeric>{formatMinutes(m.loggedMinutes)}</TD>
                  <TD numeric>{t ? formatMinutes(t.billedMinutes) : dash}</TD>
                  <TD numeric>{t ? formatMinutes(t.unbilledMinutes) : dash}</TD>
                  {mayEdit && (
                    <TD className="text-right whitespace-nowrap">
                      <Button variant="ghost" size="icon" aria-label={budgets ? `Change the rate or budget hours of ${m.name}` : `Change the rate of ${m.name}`} onClick={() => { setEditing(m); }}>
                        <EditIcon aria-hidden="true" />
                      </Button>
                      <Button variant="ghost" size="icon" aria-label={m.loggedMinutes > 0 ? `${m.name} has logged time and cannot be removed` : `Remove ${m.name} from the project`} disabled={m.loggedMinutes > 0} onClick={() => { setRemoving(m); }}>
                        <DeleteIcon aria-hidden="true" />
                      </Button>
                    </TD>
                  )}
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}
      <StaffDialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }} project={project} member={editing === 'new' || editing === null ? undefined : editing} />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => { if (!o) setRemoving(null); }}
        title={`Remove ${removing?.name ?? ''} from the project?`}
        description="They can no longer log time on it. Someone who has logged time cannot be removed."
        confirmLabel="Remove"
        pending={remove.isPending}
        onConfirm={() => { if (removing) remove.mutate(removing); }}
      />
    </Card>
  );
}

function InvoicesPanel({ summary, isLoading, error, onRetry }: { summary: ProjectBillingSummary | undefined; isLoading: boolean; error: unknown; onRetry: () => void }) {
  const { can } = useSession();
  if (error) return <Card><ErrorState error={error} onRetry={onRetry} /></Card>;
  if (isLoading || !summary) return <PageLoader />;
  return (
    <Card>
      <CardHeader title="Invoices" description="Invoices created from this project. Void invoices no longer bill the time; it can be invoiced again." />
      {summary.invoices.length === 0 ? (
        <EmptyState title="Not invoiced yet" description="Use Create invoice to bill this project. The invoice is created as a draft in Sales." />
      ) : (
        <Table caption="Invoices of the project">
          <THead>
            <TR>
              <TH>Invoice#</TH>
              <TH>Date</TH>
              <TH>Billed for</TH>
              <TH>Status</TH>
              <TH numeric>Project amount</TH>
              <TH numeric>Invoice total</TH>
            </TR>
          </THead>
          <TBody>
            {summary.invoices.map((i) => (
              <TR key={i.invoiceId} className={i.status === 'void' ? 'text-muted-foreground' : undefined}>
                <TD>
                  {can('sales', 'view') ? (
                    <Link to={invoicePath(i.invoiceId)} className="font-medium text-accent hover:underline">{i.invoiceNumber}</Link>
                  ) : (
                    i.invoiceNumber
                  )}
                </TD>
                <TD className="whitespace-nowrap">{formatDate(i.invoiceDate)}</TD>
                <TD>{i.kind === 'time' ? 'Logged time' : 'Fixed cost'}</TD>
                <TD><StatusBadge status={i.status} /></TD>
                <TD numeric><Money value={i.amount} /></TD>
                <TD numeric><Money value={i.total} /></TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}
    </Card>
  );
}

function DetailsPanel({ project: p }: { project: Project }) {
  const { can } = useSession();
  const items: { label: string; value: ReactNode; wide?: boolean }[] = [
    { label: 'Customer', value: can('customers', 'view') ? <Link to={`/customers/${p.customer.id}`} className="text-accent hover:underline">{p.customer.displayName}</Link> : p.customer.displayName },
    { label: 'Project code', value: p.projectCode ?? dash },
    { label: 'Billing method', value: billingMethodLabel(p.billingMethod) },
    ...(p.billingMethod === 'fixed_cost' ? [{ label: 'Total project cost', value: <Money value={p.fixedCostAmount} /> }] : []),
    ...(p.billingMethod === 'project_hours' ? [{ label: 'Rate per hour', value: <Money value={p.hourlyRate} /> }] : []),
    {
      label: 'Budget',
      value:
        p.budgetType === 'hours' ? (
          `Total project hours: ${formatMinutes(p.budgetMinutes ?? 0)}`
        ) : p.budgetType === 'amount' ? (
          <>
            Total project cost: <Money value={p.budgetAmount} />
          </>
        ) : p.budgetType === 'hours_per_task' ? (
          `Hours per task (${formatMinutes(p.tasks.reduce((n, t) => n + (t.budgetMinutes ?? 0), 0))} in all)`
        ) : p.budgetType === 'hours_per_staff' ? (
          `Hours per staff (${formatMinutes(p.staff.reduce((n, s) => n + (s.budgetMinutes ?? 0), 0))} in all)`
        ) : (
          'No budget'
        ),
    },
    { label: 'SAC code', value: p.sacCode ?? dash },
    { label: 'Created', value: formatDate(p.createdAt) },
    { label: 'Description', value: p.description ? <span className="whitespace-pre-line">{p.description}</span> : dash, wide: true },
  ];
  return (
    <Card>
      <CardHeader title="Project details" />
      <CardBody>
        <DescriptionList items={items} />
      </CardBody>
    </Card>
  );
}
