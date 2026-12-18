import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { AuditTrail } from '@/components/common/audit-trail';
import { Pagination } from '@/components/data-display/data-table';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { useGstStates } from '@/components/forms/entity-selects';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApproveIcon, DeleteIcon, EditIcon, MoreIcon, VoidIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { employeeApi, employeeKeys, type Employee } from '../api';

type DialogKind = 'deactivate' | 'activate' | 'delete' | null;

/** One employee: profile, masked salary account, standing pay, payroll history and audit history. */
export default function EmployeeDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState('overview');
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const q = useQuery({ queryKey: employeeKeys.one(id), queryFn: ({ signal }) => employeeApi.get(id, signal), enabled: !deleted });
  const states = useGstStates();

  const done = (e: Employee, message: string) => {
    qc.setQueryData(employeeKeys.one(e.id), e);
    void qc.invalidateQueries({ queryKey: ['employees', 'list'] });
    void qc.invalidateQueries({ queryKey: ['payroll-runs', 'defaults'] });
    notify.success(message, `${e.employeeNumber} · ${e.displayName}`);
    setDialog(null);
  };
  const failed = (err: unknown, title: string) => {
    notify.error(err, title);
    setDialog(null);
    if (asApiError(err).status === 409) void q.refetch();
  };
  const activate = useMutation({ mutationFn: (e: Employee) => employeeApi.activate(e.id, e.version), onSuccess: (e) => { done(e, 'Employee activated'); }, onError: (err) => { failed(err, 'Could not activate the employee'); } });
  const deactivate = useMutation({ mutationFn: (e: Employee) => employeeApi.deactivate(e.id, e.version), onSuccess: (e) => { done(e, 'Employee deactivated'); }, onError: (err) => { failed(err, 'Could not deactivate the employee'); } });
  const remove = useMutation({
    mutationFn: () => employeeApi.remove(id),
    onSuccess: () => {
      notify.success('Employee deleted');
      setDeleted(true);
      void qc.invalidateQueries({ queryKey: ['employees', 'list'] });
      void Promise.resolve(navigate('/employees', { replace: true })).then(() => { qc.removeQueries({ queryKey: employeeKeys.one(id) }); });
    },
    onError: (err) => {
      const e = asApiError(err);
      setDialog(null);
      // The backend's refusal says where the employee is used and to deactivate instead: show it on the page.
      if (e.status === 409) { setRefusal(e.message); void q.refetch(); }
      else notify.error(err, 'Could not delete the employee');
    },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const e = q.data;
  const active = e.status === 'active';
  const busy = activate.isPending || deactivate.isPending || remove.isPending;
  const inUse = e.usage.payrollRuns + e.usage.projects + e.usage.timeEntries > 0;
  const stateName = e.workState ? `${e.workState} · ${states.data?.find((x) => x.code === e.workState)?.name ?? ''}` : null;
  const earnings = e.salaryComponents.filter((c) => c.kind === 'earning');
  const deductions = e.salaryComponents.filter((c) => c.kind === 'deduction');
  const mayEdit = can('employees', 'edit');
  const mayDelete = can('employees', 'delete');

  return (
    <PageContainer>
      <PageHeader
        title={e.displayName}
        documentTitle={`${e.displayName} · Employees`}
        breadcrumbs={[{ label: 'Employees', to: '/employees' }, { label: e.displayName }]}
        status={<StatusBadge status={e.status} />}
        description={[e.employeeNumber, e.designation, e.department].filter(Boolean).join(' · ')}
        actions={
          <>
            {mayEdit && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`/employees/${e.id}/edit`}>Edit</Link>
              </Button>
            )}
            {mayEdit && !active && (
              <Button variant="secondary" icon={<ApproveIcon />} disabled={busy} onClick={() => { setDialog('activate'); }}>
                Activate
              </Button>
            )}
            {(mayEdit && active) || mayDelete ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More employee actions" disabled={busy}>
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>{e.employeeNumber}</DropdownMenuLabel>
                  {mayEdit && active && (
                    <DropdownMenuItem onSelect={() => { setDialog('deactivate'); }}>
                      <VoidIcon aria-hidden="true" /> Deactivate
                    </DropdownMenuItem>
                  )}
                  {mayDelete && (
                    <DropdownMenuItem destructive onSelect={() => { setRefusal(null); setDialog('delete'); }}>
                      <DeleteIcon aria-hidden="true" /> Delete
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      />

      <div className="mb-6 space-y-3">
        {refusal && (
          <InlineAlert tone="danger" title="Not deleted">
            {refusal}
          </InlineAlert>
        )}
        {!active && (
          <InlineAlert tone="info" title="Inactive">
            This employee cannot be put on new payroll runs or projects. {mayEdit ? 'Activate them to do so again.' : ''}
          </InlineAlert>
        )}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Employee sections">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          {can('payroll', 'view') && <TabsTrigger value="payroll">Payroll history</TabsTrigger>}
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <Card>
                <CardHeader title="Profile" />
                <CardBody>
                  <DescriptionList
                    items={[
                      { label: 'Employee number', value: e.employeeNumber },
                      { label: 'Name', value: e.displayName },
                      { label: 'Email', value: e.email },
                      { label: 'Phone', value: e.phone },
                      { label: 'Department', value: e.department },
                      { label: 'Designation', value: e.designation },
                      { label: 'Date of joining', value: e.dateOfJoining ? formatDate(e.dateOfJoining) : null },
                      { label: 'Date of exit', value: e.dateOfExit ? formatDate(e.dateOfExit) : null },
                      { label: 'Work location state', value: stateName },
                      { label: 'PAN', value: e.pan ? <span className="font-mono">{e.pan}</span> : null },
                    ]}
                  />
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Salary bank account" description="The account number is stored encrypted; only its last four digits are shown." />
                <CardBody>
                  {e.bankAccount ? (
                    <DescriptionList
                      items={[
                        { label: 'Account holder', value: e.bankAccount.accountHolderName },
                        { label: 'Bank', value: e.bankAccount.bankName },
                        { label: 'IFSC', value: e.bankAccount.ifsc ? <span className="font-mono">{e.bankAccount.ifsc}</span> : null },
                        {
                          label: 'Account number',
                          value: e.bankAccount.accountNumberLast4 ? (
                            <span className="font-mono">
                              <span className="sr-only">ending in </span>
                              <span aria-hidden="true">•••• </span>
                              {e.bankAccount.accountNumberLast4}
                            </span>
                          ) : null,
                        },
                      ]}
                    />
                  ) : (
                    <p className="text-sm text-muted-foreground">No salary bank account recorded.</p>
                  )}
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Standing monthly pay" description="As entered on this employee. New payroll runs start from these figures. PF, ESI, professional tax and TDS are added by the run only when switched on in Payroll settings." />
                <CardBody>
                  {e.salaryComponents.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No standing pay recorded. Enter it on the employee, or directly on each payroll run.</p>
                  ) : (
                    <div className="rounded-md border border-border">
                      <Table caption={`Standing monthly pay of ${e.displayName}`}>
                        <THead>
                          <TR>
                            <TH>Component</TH>
                            <TH>Type</TH>
                            <TH>Counts toward PF wages</TH>
                            <TH numeric>Amount</TH>
                          </TR>
                        </THead>
                        <TBody>
                          {[...earnings, ...deductions].map((c) => (
                            <TR key={c.position}>
                              <TD>{c.name}</TD>
                              <TD>{c.kind === 'earning' ? 'Earning' : 'Deduction'}</TD>
                              <TD>{c.kind === 'earning' ? (c.pfWage ? 'Yes' : 'No') : '—'}</TD>
                              <TD numeric><Money value={c.amount} /></TD>
                            </TR>
                          ))}
                        </TBody>
                        <TFoot>
                          <TR><TD colSpan={3}>Gross (earnings)</TD><TD numeric><Money value={e.standingPay.gross} /></TD></TR>
                          <TR><TD colSpan={3}>Other deductions</TD><TD numeric><Money value={e.standingPay.deductions} /></TD></TR>
                          <TR><TD colSpan={3}>Net pay before statutory deductions</TD><TD numeric><Money value={e.standingPay.net} /></TD></TR>
                        </TFoot>
                      </Table>
                    </div>
                  )}
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Statutory deductions" description="Used only when switched on in Payroll settings, with the rates your organisation entered. Not verified as statutorily compliant." />
                <CardBody>
                  <DescriptionList
                    items={[
                      { label: 'Provident fund', value: e.statutory.pfApplicable ? 'Applies' : 'Does not apply' },
                      { label: 'UAN', value: e.statutory.uan ? <span className="font-mono">{e.statutory.uan}</span> : null },
                      { label: "Employees' State Insurance", value: e.statutory.esiApplicable ? 'Applies' : 'Does not apply' },
                      { label: 'ESI number', value: e.statutory.esiNumber ? <span className="font-mono">{e.statutory.esiNumber}</span> : null },
                      { label: 'Professional tax', value: e.statutory.ptApplicable ? (e.workState ? `Applies (${stateName ?? e.workState})` : 'Applies — set the work location state') : 'Does not apply' },
                      { label: 'Monthly TDS on salary', value: e.statutory.monthlyTds ? <Money value={e.statutory.monthlyTds} /> : null },
                    ]}
                  />
                </CardBody>
              </Card>
              {e.notes && (
                <Card>
                  <CardHeader title="Notes" />
                  <CardBody><p className="text-sm whitespace-pre-line text-foreground">{e.notes}</p></CardBody>
                </Card>
              )}
            </div>
            <div className="space-y-6">
              <StatTile label="Standing net pay" value={<Money value={e.standingPay.net} />} hint={<>Gross <Money value={e.standingPay.gross} /> less other deductions <Money value={e.standingPay.deductions} />, before statutory deductions</>} />
              <Card>
                <CardHeader title="Where this employee is used" />
                <CardBody>
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Payroll runs</dt><dd className="tabular">{e.usage.payrollRuns}</dd></div>
                    <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Projects (as staff)</dt><dd className="tabular">{e.usage.projects}</dd></div>
                    <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Time entries</dt><dd className="tabular">{e.usage.timeEntries}</dd></div>
                  </dl>
                  <p className="mt-3 text-xs text-muted-foreground">
                    {inUse ? 'An employee in use cannot be deleted; deactivate them instead.' : 'Not used yet: the employee can still be deleted.'}
                  </p>
                </CardBody>
              </Card>
            </div>
          </div>
        </TabsContent>
        {can('payroll', 'view') && <TabsContent value="payroll">{tab === 'payroll' && <PayrollHistory employee={e} />}</TabsContent>}
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType="employee" entityId={e.id} />}</TabsContent>
      </Tabs>

      <ConfirmDialog
        open={dialog === 'deactivate'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Deactivate ${e.displayName}?`}
        description="The employee stays on record with their payroll history, but cannot be put on new payroll runs. A draft run that includes them cannot be approved until they are removed or reactivated."
        confirmLabel="Deactivate"
        pending={deactivate.isPending}
        onConfirm={() => { deactivate.mutate(e); }}
      />
      <ConfirmDialog
        open={dialog === 'activate'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Activate ${e.displayName}?`}
        description="The employee can be put on payroll runs again."
        confirmLabel="Activate"
        tone="primary"
        pending={activate.isPending}
        onConfirm={() => { activate.mutate(e); }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Delete ${e.displayName}?`}
        description={
          inUse
            ? 'This employee is used on payroll runs, projects or timesheets, so CORREM BOOKS will refuse to delete them. Deactivate them instead.'
            : 'This cannot be undone. Only employees never used on a payroll run, project or timesheet can be deleted.'
        }
        confirmLabel="Delete"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
    </PageContainer>
  );
}

/** The payroll runs this employee is on, with their own figures, linking to each run. */
function PayrollHistory({ employee }: { employee: Employee }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: employeeKeys.history(employee.id, page), queryFn: ({ signal }) => employeeApi.history(employee.id, page, signal), placeholderData: keepPreviousData });
  if (q.isPending) return <Card><CardBody className="space-y-3 pt-5"><Skeleton className="h-5 w-60" /><Skeleton className="h-24 w-full" /></CardBody></Card>;
  if (q.error) return <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>;
  if (q.data.items.length === 0) {
    return (
      <Card>
        <EmptyState title="Not on any payroll run yet" description="Runs that include this employee appear here once created." action={<Button variant="secondary" asChild><Link to="/employees/payroll">Go to payroll</Link></Button>} />
      </Card>
    );
  }
  return (
    <Card>
      <CardHeader title="Payroll history" description="The figures entered for this employee on each run." />
      <CardBody className="px-0 pb-0">
        <Table caption={`Payroll runs of ${employee.displayName}`}>
          <THead>
            <TR>
              <TH>Payroll#</TH>
              <TH>Period</TH>
              <TH>Pay date</TH>
              <TH>Status</TH>
              <TH numeric>Gross</TH>
              <TH numeric>Deductions</TH>
              <TH numeric>Net</TH>
            </TR>
          </THead>
          <TBody>
            {q.data.items.map((h) => (
              <TR key={h.payrollRunId} className={h.status === 'void' ? 'text-muted-foreground' : undefined}>
                <TD><Link to={`/employees/payroll/${h.payrollRunId}`} className="font-medium text-accent hover:underline">{h.payrollNumber}</Link></TD>
                <TD className="whitespace-nowrap">{formatDate(h.periodStart)} – {formatDate(h.periodEnd)}</TD>
                <TD className="whitespace-nowrap">{formatDate(h.payDate)}</TD>
                <TD><StatusBadge status={h.status} /></TD>
                <TD numeric><Money value={h.grossAmount} /></TD>
                <TD numeric><Money value={h.deductions} /></TD>
                <TD numeric className="font-medium"><Money value={h.netAmount} /></TD>
              </TR>
            ))}
          </TBody>
        </Table>
        {q.data.meta.totalPages > 1 && (
          <div className="border-t border-border">
            <Pagination meta={q.data.meta} onPageChange={setPage} onPageSizeChange={undefined} />
          </div>
        )}
      </CardBody>
    </Card>
  );
}
