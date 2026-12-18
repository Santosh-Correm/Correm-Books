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
import { payrollApi, payrollKeys, type PayComponent } from '../api';
import { StatementPrintStyles } from '../components/shared';
import { StatementSheet } from '../components/statement-parts';

/**
 * One employee's pay on one run, as entered, ready to print. It is a record of
 * the figures typed into CORREM BOOKS — never presented as a statutory payslip.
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
      </StatementSheet>
    </PageContainer>
  );
}

function ComponentTable({ title, rows, totalLabel, total, employee }: { title: string; rows: PayComponent[]; totalLabel: string; total: string; employee: string }) {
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
                <TD>{c.name}</TD>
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
