import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { PrintIcon } from '@/constants/icons';
import { payrollApi, payrollKeys, STATUTORY_LABELS, type PayrollRunComponent } from '../api';
import { StatementPrintStyles, StatutoryNotice } from '../components/shared';
import { StatementSheet } from '../components/statement-parts';
import { LineStatutoryMessages } from '../components/statutory-parts';

/**
 * One employee's pay on one run, ready to print: the figures typed into
 * CORREM BOOKS, plus any PF, ESI, professional tax and TDS calculated from the
 * organisation's own payroll settings — never presented as a statutory payslip.
 */
export default function PayStatementPage() {
  const { id = '', employeeId = '' } = useParams();
  const { me } = useSession();
  const q = useQuery({ queryKey: payrollKeys.one(id), queryFn: ({ signal }) => payrollApi.get(id, signal) });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const r = q.data;
  const line = r.lines.find((l) => l.employee.id === employeeId);
  const crumbs = [{ label: 'Payroll', to: '/employees/payroll' }, { label: r.payrollNumber, to: `/employees/payroll/${r.id}` }, { label: 'Pay statement' }];
  if (!line) {
    return (
      <PageContainer width="narrow">
        <PageHeader title="Pay statement" breadcrumbs={crumbs} />
        <EmptyState
          title="This employee is not on this run"
          description={`${r.payrollNumber} has no pay for this employee.`}
          action={<Button variant="secondary" asChild><Link to={`/employees/payroll/${r.id}`}>Back to {r.payrollNumber}</Link></Button>}
        />
      </PageContainer>
    );
  }
  const earnings = line.components.filter((c) => c.kind === 'earning');
  const deductions = line.components.filter((c) => c.kind === 'deduction');
  const e = line.employee;
  const statutoryRows = deductions.filter((c) => c.statutoryCode);
  const hasEmployer = line.employerPf !== '0.00' || line.employerEsi !== '0.00';
  const showStatutory = statutoryRows.length > 0 || hasEmployer || line.statutory.warnings.length > 0;

  return (
    <PageContainer width="narrow">
      <StatementPrintStyles />
      <div className="print-hidden">
        <PageHeader
          title={`Pay statement · ${e.displayName}`}
          documentTitle={`Pay statement ${e.employeeNumber} ${r.payrollNumber}`}
          breadcrumbs={crumbs}
          actions={
            <>
              <Button variant="outline" asChild>
                <Link to={`/employees/payroll/${r.id}`}>Back to run</Link>
              </Button>
              <Button icon={<PrintIcon />} onClick={() => { window.print(); }}>
                Print
              </Button>
            </>
          }
        />
      </div>
      <StatementSheet organisation={me.organisation.name} title="Pay statement" run={r} labelledBy="pay-statement-title">
        <DescriptionList
          columns={2}
          items={[
            { label: 'Employee', value: e.displayName },
            { label: 'Employee number', value: e.employeeNumber },
            { label: 'Department', value: e.department },
            { label: 'Designation', value: e.designation },
          ]}
        />
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <ComponentTable title="Earnings" rows={earnings} totalLabel="Gross pay" total={line.grossAmount} employee={e.displayName} />
          <ComponentTable title="Deductions" rows={deductions} totalLabel="Total deductions" total={line.deductions} employee={e.displayName} />
        </div>
        <div className="mt-6 flex items-center justify-between rounded-md border border-border bg-surface-muted px-4 py-3">
          <span className="text-sm font-semibold text-foreground">Net pay</span>
          <span className="text-lg font-semibold"><Money value={line.netAmount} /></span>
        </div>
        {showStatutory && (
          <section aria-labelledby="pay-statement-statutory" className="mt-6 space-y-3">
            <h3 id="pay-statement-statutory" className="text-sm font-semibold text-foreground">Statutory deductions and employer contributions</h3>
            <StatutoryNotice>
              <p className="mt-1">{r.statutory.rounding}</p>
            </StatutoryNotice>
            <DescriptionList
              columns={2}
              items={[
                { label: 'PF wages (earnings counted toward PF)', value: <Money value={line.statutory.pfWages} /> },
                { label: 'PF wages the rates were applied to', value: line.statutory.pfWagesCounted ? <Money value={line.statutory.pfWagesCounted} /> : 'PF not applied' },
                { label: 'Gross pay ESI was applied to', value: line.statutory.esiWages ? <Money value={line.statutory.esiWages} /> : 'ESI not applied' },
                { label: 'Employer PF (not deducted from pay)', value: <Money value={line.employerPf} /> },
                { label: 'Employer ESI (not deducted from pay)', value: <Money value={line.employerEsi} /> },
              ]}
            />
            <LineStatutoryMessages warnings={line.statutory.warnings} notes={line.statutory.notes} className="space-y-0.5 text-sm" />
          </section>
        )}
      </StatementSheet>
    </PageContainer>
  );
}

function ComponentTable({ title, rows, totalLabel, total, employee }: { title: string; rows: PayrollRunComponent[]; totalLabel: string; total: string; employee: string }) {
  return (
    <div className="rounded-md border border-border">
      <Table caption={`${title} of ${employee}`}>
        <THead>
          <TR>
            <TH>{title}</TH>
            <TH numeric>Amount</TH>
          </TR>
        </THead>
        <TBody>
          {rows.length === 0 ? (
            <TR><TD colSpan={2} className="text-muted-foreground">None</TD></TR>
          ) : (
            rows.map((c) => (
              <TR key={c.position}>
                <TD>
                  {c.statutoryCode ? STATUTORY_LABELS[c.statutoryCode] : c.name}
                  {c.statutoryCode && <span className="block text-xs text-muted-foreground">Calculated from your payroll settings</span>}
                </TD>
                <TD numeric><Money value={c.amount} /></TD>
              </TR>
            ))
          )}
        </TBody>
        <TFoot>
          <TR>
            <TD>{totalLabel}</TD>
            <TD numeric><Money value={total} /></TD>
          </TR>
        </TFoot>
      </Table>
    </div>
  );
}
