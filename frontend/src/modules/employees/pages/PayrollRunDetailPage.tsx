import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { AuditTrail } from '@/components/common/audit-trail';
import { JournalEntries } from '@/components/common/journal-entries';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApproveIcon, CalculatorIcon, DeleteIcon, EditIcon, MoreIcon, PaymentIcon, PrintIcon, VoidIcon } from '@/constants/icons';
import { formatDate, formatDateTime } from '@/utils/dates';
import { accountLabel, canApproveRun, canEditRun, canPayRun, canVoidRun, payrollApi, payrollKeys, type PayrollPayBody, type PayrollRun } from '../api';
import { RecordPaymentDialog } from '../components/record-payment-dialog';
import { ManualPayrollNotice, ReasonDialog } from '../components/shared';
import { LineStatutoryMessages, RunStatutoryDetails } from '../components/statutory-parts';

type DialogKind = 'approve' | 'pay' | 'void' | 'delete' | null;

/** One payroll run: totals, each employee's pay as entered, ledger postings, history and its actions. */
export default function PayrollRunDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState('overview');
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [actionError, setActionError] = useState<{ title: string; message: string; recalculate?: boolean } | null>(null);
  const [deleted, setDeleted] = useState(false);
  const q = useQuery({ queryKey: payrollKeys.one(id), queryFn: ({ signal }) => payrollApi.get(id, signal), enabled: !deleted });

  const changed = (r: PayrollRun, message: string) => {
    qc.setQueryData(payrollKeys.one(r.id), r);
    void qc.invalidateQueries({ queryKey: ['payroll-runs', 'list'] });
    void qc.invalidateQueries({ queryKey: payrollKeys.latest });
    void qc.invalidateQueries({ queryKey: ['journals', 'source'] });
    void qc.invalidateQueries({ predicate: (x) => x.queryKey[0] === 'employees' && x.queryKey[2] === 'payroll-history' });
    void qc.invalidateQueries({ queryKey: ['audit-logs'] });
    notify.success(message, `${r.payrollNumber} · ${r.status}`);
    setActionError(null);
    setDialog(null);
  };
  const failed = (err: unknown, title: string) => {
    setDialog(null);
    // The backend's refusal (inactive employee, locked period, overlapping run…) stays on the page.
    const e = asApiError(err);
    setActionError({ title, message: e.message, recalculate: e.rule === 'statutory_settings_changed' });
    if (e.status === 409) void q.refetch();
  };
  const approve = useMutation({ mutationFn: (r: PayrollRun) => payrollApi.approve(r.id, r.version), onSuccess: (r) => { changed(r, 'Payroll run approved and posted'); }, onError: (err) => { failed(err, 'Not approved'); } });
  const pay = useMutation({ mutationFn: (body: PayrollPayBody) => payrollApi.pay(id, body), onSuccess: (r) => { changed(r, 'Payment recorded'); } });
  const recalculate = useMutation({
    mutationFn: (r: PayrollRun) => payrollApi.recalculate(r.id, r.version),
    onSuccess: (r) => { changed(r, 'Statutory deductions recalculated'); },
    onError: (err) => { failed(err, 'Not recalculated'); },
  });
  const voidRun = useMutation({ mutationFn: (v: { run: PayrollRun; reason: string }) => payrollApi.void(v.run.id, v.run.version, v.reason), onSuccess: (r) => { changed(r, 'Payroll run voided'); }, onError: (err) => { failed(err, 'Not voided'); } });
  const remove = useMutation({
    mutationFn: () => payrollApi.remove(id),
    onSuccess: () => {
      notify.success('Draft payroll run deleted');
      setDeleted(true);
      void qc.invalidateQueries({ queryKey: ['payroll-runs', 'list'] });
      void Promise.resolve(navigate('/employees/payroll', { replace: true })).then(() => { qc.removeQueries({ queryKey: payrollKeys.one(id) }); });
    },
    onError: (err) => { failed(err, 'Not deleted'); },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const r = q.data;
  const busy = approve.isPending || pay.isPending || voidRun.isPending || remove.isPending || recalculate.isPending;
  const mayApprove = can('payroll', 'approve');
  const showApprove = mayApprove && canApproveRun(r.status);
  const showPay = mayApprove && canPayRun(r.status);
  const showVoid = mayApprove && canVoidRun(r.status);
  const showEdit = can('payroll', 'edit') && canEditRun(r.status);
  const showDelete = can('payroll', 'delete') && r.status === 'draft';
  const employeeLinks = can('employees', 'view');
  const st = r.statutory;
  const showStatutory = st.anyEnabled || r.employerContributionsTotal !== '0.00' || r.lines.some((l) => l.components.some((c) => c.statutoryCode));
  const stale = r.status === 'draft' && !st.upToDate;
  const mayRecalculate = can('payroll', 'edit') && r.status === 'draft';
  const recalcButton = mayRecalculate && (
    <Button size="sm" variant="secondary" icon={<CalculatorIcon />} loading={recalculate.isPending} disabled={busy} onClick={() => { recalculate.mutate(r); }}>
      Recalculate statutory deductions
    </Button>
  );

  return (
    <PageContainer>
      <PageHeader
        title={r.payrollNumber}
        documentTitle={`${r.payrollNumber} · Payroll`}
        breadcrumbs={[{ label: 'Payroll', to: '/employees/payroll' }, { label: r.payrollNumber }]}
        status={<StatusBadge status={r.status} />}
        description={`Pay period ${formatDate(r.periodStart)} – ${formatDate(r.periodEnd)} · Pay date ${formatDate(r.payDate)}`}
        actions={
          <>
            {showEdit && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`/employees/payroll/${r.id}/edit`}>Edit</Link>
              </Button>
            )}
            {showApprove && (
              <Button icon={<ApproveIcon />} disabled={busy} onClick={() => { setDialog('approve'); }}>
                Approve
              </Button>
            )}
            {showPay && (
              <Button icon={<PaymentIcon />} disabled={busy} onClick={() => { setDialog('pay'); }}>
                Record payment
              </Button>
            )}
            <Button variant="outline" asChild icon={<PrintIcon />}>
              <Link to={`/employees/payroll/${r.id}/summary`}>Payroll summary</Link>
            </Button>
            {(showVoid || showDelete) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More payroll run actions" disabled={busy}>
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>{r.payrollNumber}</DropdownMenuLabel>
                  {showVoid && (
                    <DropdownMenuItem destructive onSelect={() => { setDialog('void'); }}>
                      <VoidIcon aria-hidden="true" /> Void
                    </DropdownMenuItem>
                  )}
                  {showDelete && (
                    <DropdownMenuItem destructive onSelect={() => { setDialog('delete'); }}>
                      <DeleteIcon aria-hidden="true" /> Delete
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      <div className="mb-6 space-y-3">
        <ManualPayrollNotice />
        {actionError && (
          <InlineAlert tone="danger" title={actionError.title}>
            {actionError.message}
            {actionError.recalculate && recalcButton && <div className="mt-2">{recalcButton}</div>}
          </InlineAlert>
        )}
        {stale && !actionError?.recalculate && (
          <InlineAlert tone="warning" title="Payroll settings changed since this run was calculated">
            The statutory deductions on this draft were worked out with payroll settings version {String(st.settingsVersion ?? 0)}; the settings are now at version {String(st.currentSettingsVersion)}.
            Recalculate them before approving{mayRecalculate ? '' : ' (someone who can edit payroll runs can do this)'}.
            {recalcButton && <div className="mt-2">{recalcButton}</div>}
          </InlineAlert>
        )}
        {r.status === 'void' && (
          <InlineAlert tone="info" title="Voided">
            Voided {r.voidedAt ? formatDateTime(r.voidedAt) : ''}{r.voidReason ? ` — ${r.voidReason}` : ''}. Its ledger postings were reversed; the figures stay for reference.
          </InlineAlert>
        )}
        {r.status === 'draft' && (
          <InlineAlert tone="info" title="Draft">
            Nothing is posted to the ledger until the run is approved. Check every figure with your payroll adviser before approving.
          </InlineAlert>
        )}
      </div>

      <section aria-label="Run totals" className={showStatutory ? 'mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5' : 'mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4'}>
        <StatTile label="Employees" value={<span className="tabular">{r.employeeCount}</span>} />
        <StatTile label="Gross pay" value={<Money value={r.grossTotal} />} />
        <StatTile label="Deductions" value={<Money value={r.deductionsTotal} />} hint={showStatutory ? 'Statutory and other deductions' : undefined} />
        <StatTile label="Net pay" value={<Money value={r.netTotal} />} hint={r.status === 'paid' && r.paymentDate ? `Paid ${formatDate(r.paymentDate)}` : r.status === 'approved' ? 'Owed to employees' : undefined} />
        {showStatutory && <StatTile label="Employer contributions" value={<Money value={r.employerContributionsTotal} />} hint="Employer PF and ESI, on top of gross pay" />}
      </section>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Payroll run sections">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="journal">Accounting entries</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="space-y-6">
            <Card>
              <CardHeader
                title="Pay by employee"
                description={
                  showStatutory
                    ? "Earnings and other deductions as entered; PF, ESI, professional tax and TDS calculated from your organisation's payroll settings. Open a pay statement to see and print one employee's figures."
                    : "As entered on this run. Open a pay statement to print one employee's figures."
                }
              />
              <CardBody className="px-0 pb-0">
                <div className="overflow-x-auto scrollbar-thin">
                  <Table caption={`Pay by employee on ${r.payrollNumber}`}>
                    <THead>
                      <TR>
                        <TH>Employee</TH>
                        <TH>Department</TH>
                        <TH numeric>Gross</TH>
                        <TH numeric>Deductions</TH>
                        <TH numeric>Net pay</TH>
                        {showStatutory && <TH numeric>Employer PF</TH>}
                        {showStatutory && <TH numeric>Employer ESI</TH>}
                        <TH><span className="sr-only">Pay statement</span></TH>
                      </TR>
                    </THead>
                    <TBody>
                      {r.lines.map((l) => (
                        <TR key={l.lineNumber}>
                          <TD>
                            {employeeLinks ? (
                              <Link to={`/employees/${l.employee.id}`} className="font-medium text-accent hover:underline">{l.employee.displayName}</Link>
                            ) : (
                              <span className="font-medium">{l.employee.displayName}</span>
                            )}
                            <span className="block text-xs text-muted-foreground">
                              {l.employee.employeeNumber}
                              {l.employee.status === 'inactive' ? ' · inactive' : ''}
                            </span>
                            {showStatutory && <LineStatutoryMessages warnings={l.statutory.warnings} notes={l.statutory.notes} />}
                          </TD>
                          <TD>{l.employee.department ?? <span className="text-muted-foreground">—</span>}</TD>
                          <TD numeric><Money value={l.grossAmount} /></TD>
                          <TD numeric><Money value={l.deductions} /></TD>
                          <TD numeric className="font-medium"><Money value={l.netAmount} /></TD>
                          {showStatutory && <TD numeric><Money value={l.employerPf} /></TD>}
                          {showStatutory && <TD numeric><Money value={l.employerEsi} /></TD>}
                          <TD className="text-right whitespace-nowrap">
                            <Link to={`/employees/payroll/${r.id}/statements/${l.employee.id}`} className="text-sm text-accent hover:underline">
                              Pay statement<span className="sr-only">{` of ${l.employee.displayName}`}</span>
                            </Link>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                    <TFoot>
                      <TR>
                        <TD colSpan={2}>Total ({r.employeeCount})</TD>
                        <TD numeric><Money value={r.grossTotal} /></TD>
                        <TD numeric><Money value={r.deductionsTotal} /></TD>
                        <TD numeric><Money value={r.netTotal} /></TD>
                        {showStatutory && <TD numeric><Money value={st.totals.pfEmployer} /></TD>}
                        {showStatutory && <TD numeric><Money value={st.totals.esiEmployer} /></TD>}
                        <TD />
                      </TR>
                    </TFoot>
                  </Table>
                </div>
              </CardBody>
            </Card>
            {showStatutory && (
              <Card>
                <CardHeader title="Statutory deductions" description="Worked out by CORREM BOOKS from the rates, ceilings and slabs your organisation entered in Payroll settings." />
                <CardBody>
                  <RunStatutoryDetails run={r} />
                </CardBody>
              </Card>
            )}
            <Card>
              <CardHeader title="Details" />
              <CardBody>
                <DescriptionList
                  items={[
                    { label: 'Pay period', value: `${formatDate(r.periodStart)} – ${formatDate(r.periodEnd)}` },
                    { label: 'Pay date', value: formatDate(r.payDate) },
                    { label: 'Salary expense account', value: accountLabel(r.expenseAccount) },
                    { label: 'Net pay payable account', value: accountLabel(r.payableAccount) },
                    { label: 'Deductions payable account', value: r.deductionsAccount ? accountLabel(r.deductionsAccount) : null },
                    { label: 'Approved', value: r.approvedAt ? formatDateTime(r.approvedAt) : null },
                    { label: 'Payment date', value: r.paymentDate ? formatDate(r.paymentDate) : null },
                    { label: 'Paid through', value: r.paidThroughAccount ? accountLabel(r.paidThroughAccount) : null },
                    { label: 'Payment reference', value: r.paymentReference },
                    {
                      label: 'Ledger postings',
                      value:
                        r.journals.approval || r.journals.payment ? (
                          <span className="flex flex-wrap gap-x-3">
                            {r.journals.approval && (
                              can('accounting', 'view') ? <Link to={`/accounting/journals/${r.journals.approval.id}`} className="text-accent hover:underline">Approval #{r.journals.approval.entryNumber}</Link> : <span>Approval #{r.journals.approval.entryNumber}</span>
                            )}
                            {r.journals.payment && (
                              can('accounting', 'view') ? <Link to={`/accounting/journals/${r.journals.payment.id}`} className="text-accent hover:underline">Payment #{r.journals.payment.entryNumber}</Link> : <span>Payment #{r.journals.payment.entryNumber}</span>
                            )}
                          </span>
                        ) : null,
                    },
                    { label: 'Notes', value: r.notes ? <span className="whitespace-pre-line">{r.notes}</span> : null, wide: true },
                  ]}
                />
              </CardBody>
            </Card>
          </div>
        </TabsContent>
        <TabsContent value="journal">
          {tab === 'journal' && (
            <div className="space-y-6">
              <section aria-labelledby="payroll-approval-postings" className="space-y-3">
                <h2 id="payroll-approval-postings" className="text-sm font-semibold text-foreground">Approval (and its reversal when voided)</h2>
                <JournalEntries sourceType="payroll_run" sourceId={r.id} />
              </section>
              <section aria-labelledby="payroll-payment-postings" className="space-y-3">
                <h2 id="payroll-payment-postings" className="text-sm font-semibold text-foreground">Payment (and its reversal when voided)</h2>
                <JournalEntries sourceType="payroll_payment" sourceId={r.id} />
              </section>
            </div>
          )}
        </TabsContent>
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType="payroll_run" entityId={r.id} />}</TabsContent>
      </Tabs>

      <ConfirmDialog
        open={dialog === 'approve'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Approve ${r.payrollNumber}?`}
        description={
          <div className="space-y-2">
            {showStatutory ? (
              <>
                <p>
                  This posts one journal entry dated {formatDate(r.payDate)}: gross pay <Money value={r.grossTotal} /> to {accountLabel(r.expenseAccount)}
                  {st.accounts.employerContribution && st.totals.employerContributions !== '0.00' ? <> and employer contributions <Money value={st.totals.employerContributions} /> to {accountLabel(st.accounts.employerContribution)}</> : null}, and credits:
                </p>
                <ul className="list-disc space-y-0.5 pl-5">
                  <li>net pay <Money value={r.netTotal} /> to {accountLabel(r.payableAccount)}</li>
                  {st.accounts.pfPayable && (st.totals.pfEmployee !== '0.00' || st.totals.pfEmployer !== '0.00') && (
                    <li>PF <Money value={st.totals.pfEmployee} /> (employee) and <Money value={st.totals.pfEmployer} /> (employer) to {accountLabel(st.accounts.pfPayable)}</li>
                  )}
                  {st.accounts.esiPayable && (st.totals.esiEmployee !== '0.00' || st.totals.esiEmployer !== '0.00') && (
                    <li>ESI <Money value={st.totals.esiEmployee} /> (employee) and <Money value={st.totals.esiEmployer} /> (employer) to {accountLabel(st.accounts.esiPayable)}</li>
                  )}
                  {st.accounts.ptPayable && st.totals.professionalTax !== '0.00' && <li>professional tax <Money value={st.totals.professionalTax} /> to {accountLabel(st.accounts.ptPayable)}</li>}
                  {st.accounts.tdsPayable && st.totals.tds !== '0.00' && <li>TDS <Money value={st.totals.tds} /> to {accountLabel(st.accounts.tdsPayable)}</li>}
                  {r.deductionsAccount && st.totals.otherDeductions !== '0.00' && <li>other deductions <Money value={st.totals.otherDeductions} /> to {accountLabel(r.deductionsAccount)}</li>}
                </ul>
                <p>
                  Earnings and other deductions are exactly as entered. PF, ESI, professional tax and TDS were calculated from your organisation&apos;s payroll settings (rates entered by you); CORREM BOOKS has
                  not checked them against any statutory rule.
                </p>
              </>
            ) : (
              <>
                <p>
                  This posts one journal entry dated {formatDate(r.payDate)}: gross pay <Money value={r.grossTotal} /> to {accountLabel(r.expenseAccount)}, net pay <Money value={r.netTotal} /> owed in{' '}
                  {accountLabel(r.payableAccount)}
                  {r.deductionsAccount && r.deductionsTotal !== '0.00' ? <> and deductions <Money value={r.deductionsTotal} /> in {accountLabel(r.deductionsAccount)}</> : null}.
                </p>
                <p>The figures are exactly as entered; CORREM BOOKS has not checked them against any statutory rule.</p>
              </>
            )}
          </div>
        }
        confirmLabel="Approve and post"
        tone="primary"
        pending={approve.isPending}
        onConfirm={() => { approve.mutate(r); }}
      />
      {showPay && (
        <RecordPaymentDialog
          key={`${r.id}-${String(r.version)}`}
          open={dialog === 'pay'}
          onOpenChange={(o) => { if (!o) setDialog(null); }}
          run={r}
          pending={pay.isPending}
          onPay={(body) => pay.mutateAsync(body)}
        />
      )}
      <ReasonDialog
        open={dialog === 'void'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Void ${r.payrollNumber}?`}
        description={
          r.status === 'paid'
            ? 'The payment posting and then the approval posting are reversed. The run stays on record as void and its employees can be put on another run for the period.'
            : 'The approval posting is reversed. The run stays on record as void and its employees can be put on another run for the period.'
        }
        confirmLabel="Void run"
        pending={voidRun.isPending}
        onConfirm={(reason) => { voidRun.mutate({ run: r, reason }); }}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(o) => { if (!o) setDialog(null); }}
        title={`Delete ${r.payrollNumber}?`}
        description="The draft and the figures on it are deleted. Nothing was posted to the ledger."
        confirmLabel="Delete"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
    </PageContainer>
  );
}
