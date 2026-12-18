import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { ErrorState } from '@/components/feedback/states';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { PrintIcon } from '@/constants/icons';
import { accountLabel, payrollApi, payrollKeys } from '../api';
import { StatementPrintStyles } from '../components/shared';
import { StatementSheet } from '../components/statement-parts';
import { RunStatutoryDetails } from '../components/statutory-parts';

/** The whole run on one printable page: each employee's totals and the run totals, with any statutory deductions worked out from the payroll settings. */
export default function PayrollSummaryPage() {
  const { id = '' } = useParams();
  const { me } = useSession();
  const q = useQuery({ queryKey: payrollKeys.one(id), queryFn: ({ signal }) => payrollApi.get(id, signal) });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const r = q.data;
  const showStatutory = r.statutory.anyEnabled || r.employerContributionsTotal !== '0.00' || r.lines.some((l) => l.components.some((c) => c.statutoryCode));

  return (
    <PageContainer>
      <StatementPrintStyles />
      <div className="print-hidden">
        <PageHeader
          title={`Payroll summary · ${r.payrollNumber}`}
          documentTitle={`Payroll summary ${r.payrollNumber}`}
          breadcrumbs={[{ label: 'Payroll', to: '/employees/payroll' }, { label: r.payrollNumber, to: `/employees/payroll/${r.id}` }, { label: 'Summary' }]}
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
      <StatementSheet organisation={me.organisation.name} title="Payroll summary" run={r} labelledBy="payroll-summary-title">
        <DescriptionList
          columns={3}
          items={[
            { label: 'Employees', value: String(r.employeeCount) },
            { label: 'Salary expense account', value: accountLabel(r.expenseAccount) },
            { label: 'Net pay payable account', value: accountLabel(r.payableAccount) },
            { label: 'Deductions payable account', value: r.deductionsAccount ? accountLabel(r.deductionsAccount) : null },
            { label: 'Paid through', value: r.paidThroughAccount ? accountLabel(r.paidThroughAccount) : null },
            { label: 'Payment reference', value: r.paymentReference },
          ]}
        />
        <div className="mt-6 overflow-x-auto rounded-md border border-border">
          <Table caption={`Totals per employee on ${r.payrollNumber}`}>
            <THead>
              <TR>
                <TH>Employee#</TH>
                <TH>Name</TH>
                <TH>Department</TH>
                <TH numeric>Gross</TH>
                <TH numeric>Deductions</TH>
                <TH numeric>Net pay</TH>
                {showStatutory && <TH numeric>Employer PF</TH>}
                {showStatutory && <TH numeric>Employer ESI</TH>}
              </TR>
            </THead>
            <TBody>
              {r.lines.map((l) => (
                <TR key={l.lineNumber}>
                  <TD className="whitespace-nowrap">{l.employee.employeeNumber}</TD>
                  <TD>{l.employee.displayName}</TD>
                  <TD>{l.employee.department ?? ''}</TD>
                  <TD numeric><Money value={l.grossAmount} /></TD>
                  <TD numeric><Money value={l.deductions} /></TD>
                  <TD numeric><Money value={l.netAmount} /></TD>
                  {showStatutory && <TD numeric><Money value={l.employerPf} /></TD>}
                  {showStatutory && <TD numeric><Money value={l.employerEsi} /></TD>}
                </TR>
              ))}
            </TBody>
            <TFoot>
              <TR>
                <TD colSpan={3}>Total ({r.employeeCount} employee{r.employeeCount === 1 ? '' : 's'})</TD>
                <TD numeric><Money value={r.grossTotal} /></TD>
                <TD numeric><Money value={r.deductionsTotal} /></TD>
                <TD numeric><Money value={r.netTotal} /></TD>
                {showStatutory && <TD numeric><Money value={r.statutory.totals.pfEmployer} /></TD>}
                {showStatutory && <TD numeric><Money value={r.statutory.totals.esiEmployer} /></TD>}
              </TR>
            </TFoot>
          </Table>
        </div>
        {showStatutory && (
          <section aria-labelledby="payroll-summary-statutory" className="mt-6 space-y-3">
            <h3 id="payroll-summary-statutory" className="text-sm font-semibold text-foreground">Statutory deductions</h3>
            <RunStatutoryDetails run={r} />
          </section>
        )}
      </StatementSheet>
    </PageContainer>
  );
}
