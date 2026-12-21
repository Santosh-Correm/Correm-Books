import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState, type SyntheticEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { FormField } from '@/components/forms/form-field';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { DownloadIcon, SettingsIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { payrollApi, payrollKeys, statutorySummaryExportUrl } from '../api';
import { StatutoryNotice } from '../components/shared';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const iso = (d: Date) => `${String(d.getFullYear())}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** This month, as the default period. */
function thisMonth(now = new Date()) {
  return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(new Date(now.getFullYear(), now.getMonth() + 1, 0)) };
}

/**
 * Statutory deductions summary: per employee, the PF wages, PF and ESI shares,
 * professional tax and TDS of approved and paid runs whose period ends in the
 * chosen dates — figures calculated from the organisation's own settings.
 */
export default function StatutorySummaryPage() {
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const fallback = thisMonth();
  const from = DATE.test(params.get('from') ?? '') ? (params.get('from') ?? fallback.from) : fallback.from;
  const to = DATE.test(params.get('to') ?? '') ? (params.get('to') ?? fallback.to) : fallback.to;
  const [draft, setDraft] = useState({ from, to });
  const [rangeError, setRangeError] = useState<string | null>(null);
  const q = useQuery({ queryKey: payrollKeys.statutorySummary(from, to), queryFn: ({ signal }) => payrollApi.statutorySummary(from, to, signal), placeholderData: keepPreviousData });

  const apply = (ev: SyntheticEvent) => {
    ev.preventDefault();
    if (!DATE.test(draft.from) || !DATE.test(draft.to)) { setRangeError('Enter both dates.'); return; }
    if (draft.to < draft.from) { setRangeError('The end date cannot be before the start date.'); return; }
    setRangeError(null);
    setParams({ from: draft.from, to: draft.to }, { replace: true });
  };

  const s = q.data;
  return (
    <PageContainer>
      <PageHeader
        title="Statutory deductions summary"
        description="PF, ESI, professional tax and TDS on approved and paid payroll runs whose pay period ends within the dates."
        breadcrumbs={[{ label: 'Payroll', to: '/employees/payroll' }, { label: 'Statutory summary' }]}
        actions={
          <>
            <Button variant="outline" asChild icon={<SettingsIcon />}>
              <Link to="/employees/payroll/settings">Payroll settings</Link>
            </Button>
            {can('payroll', 'export') && (
              <Button variant="secondary" asChild icon={<DownloadIcon />}>
                <a href={statutorySummaryExportUrl(from, to)} download>Export as CSV</a>
              </Button>
            )}
          </>
        }
      />
      <div className="space-y-6">
        <StatutoryNotice>
          <p className="mt-1">This summary is for your own records and your adviser. CORREM BOOKS does not prepare or file PF, ESI or professional tax returns or TDS statements.</p>
        </StatutoryNotice>

        <Card>
          <CardBody className="pt-6">
            <form onSubmit={apply} noValidate className="flex flex-wrap items-end gap-3" aria-label="Summary period">
              <FormField label="Period ends from" className="w-48">
                {(f) => <Input {...f} type="date" value={draft.from} onChange={(e) => { setDraft((d) => ({ ...d, from: e.target.value })); }} />}
              </FormField>
              <FormField label="Period ends to" className="w-48">
                {(f) => <Input {...f} type="date" value={draft.to} onChange={(e) => { setDraft((d) => ({ ...d, to: e.target.value })); }} />}
              </FormField>
              <Button type="submit" variant="secondary">Show</Button>
            </form>
            {rangeError && <p className="mt-2 text-xs font-medium text-danger" role="alert">{rangeError}</p>}
          </CardBody>
        </Card>

        {q.error ? (
          <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
        ) : !s ? (
          <Card><CardBody className="space-y-2 pt-6"><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-full" /><Skeleton className="h-6 w-2/3" /></CardBody></Card>
        ) : (
          <>
            {s.truncated && (
              <InlineAlert tone="warning" title="Not every run is included">
                The dates cover more payroll runs than one summary shows. Narrow the dates to see them all.
              </InlineAlert>
            )}
            <Card>
              <CardHeader
                title={`${formatDate(s.from)} – ${formatDate(s.to)}`}
                description={s.runs.length === 0 ? 'No approved or paid payroll run ends in these dates.' : `${String(s.runs.length)} payroll run${s.runs.length === 1 ? '' : 's'}, ${String(s.employees.length)} employee${s.employees.length === 1 ? '' : 's'}.`}
              />
              <CardBody className="px-0 pb-0">
                {s.employees.length === 0 ? (
                  <EmptyState title="Nothing to summarise" description="Approved and paid runs with statutory deductions in these dates appear here." />
                ) : (
                  <div className="overflow-x-auto scrollbar-thin">
                    <Table caption={`Statutory deductions from ${formatDate(s.from)} to ${formatDate(s.to)}`}>
                      <THead>
                        <TR>
                          <TH>Employee</TH>
                          <TH>UAN</TH>
                          <TH>ESI number</TH>
                          <TH numeric>Runs</TH>
                          <TH numeric>PF wages</TH>
                          <TH numeric>PF employee</TH>
                          <TH numeric>PF employer</TH>
                          <TH numeric>ESI wages</TH>
                          <TH numeric>ESI employee</TH>
                          <TH numeric>ESI employer</TH>
                          <TH numeric>Professional tax</TH>
                          <TH numeric>TDS</TH>
                          <TH numeric>Total</TH>
                        </TR>
                      </THead>
                      <TBody>
                        {s.employees.map((e) => (
                          <TR key={e.employee.id}>
                            <TD>
                              {can('employees', 'view') ? (
                                <Link to={`/employees/${e.employee.id}`} className="font-medium text-accent hover:underline">{e.employee.displayName}</Link>
                              ) : (
                                <span className="font-medium">{e.employee.displayName}</span>
                              )}
                              <span className="block text-xs text-muted-foreground">{e.employee.employeeNumber}</span>
                            </TD>
                            <TD className="font-mono">{e.employee.uan ?? <span className="text-muted-foreground">—</span>}</TD>
                            <TD className="font-mono">{e.employee.esiNumber ?? <span className="text-muted-foreground">—</span>}</TD>
                            <TD numeric>{e.runs}</TD>
                            <TD numeric><Money value={e.pfWages} /></TD>
                            <TD numeric><Money value={e.pfEmployee} /></TD>
                            <TD numeric><Money value={e.pfEmployer} /></TD>
                            <TD numeric><Money value={e.esiWages} /></TD>
                            <TD numeric><Money value={e.esiEmployee} /></TD>
                            <TD numeric><Money value={e.esiEmployer} /></TD>
                            <TD numeric><Money value={e.professionalTax} /></TD>
                            <TD numeric><Money value={e.tds} /></TD>
                            <TD numeric className="font-medium"><Money value={e.total} /></TD>
                          </TR>
                        ))}
                      </TBody>
                      <TFoot>
                        <TR>
                          <TD colSpan={4}>Total ({s.employees.length})</TD>
                          <TD numeric><Money value={s.totals.pfWages} /></TD>
                          <TD numeric><Money value={s.totals.pfEmployee} /></TD>
                          <TD numeric><Money value={s.totals.pfEmployer} /></TD>
                          <TD numeric><Money value={s.totals.esiWages} /></TD>
                          <TD numeric><Money value={s.totals.esiEmployee} /></TD>
                          <TD numeric><Money value={s.totals.esiEmployer} /></TD>
                          <TD numeric><Money value={s.totals.professionalTax} /></TD>
                          <TD numeric><Money value={s.totals.tds} /></TD>
                          <TD numeric><Money value={s.totals.total} /></TD>
                        </TR>
                      </TFoot>
                    </Table>
                  </div>
                )}
              </CardBody>
            </Card>
            {s.runs.length > 0 && (
              <Card>
                <CardHeader title="Runs included" />
                <CardBody>
                  <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
                    {s.runs.map((r) => (
                      <li key={r.id}>
                        <Link to={`/employees/payroll/${r.id}`} className="font-medium text-accent hover:underline">{r.payrollNumber}</Link>
                        <span className="text-muted-foreground"> · {formatDate(r.periodStart)} – {formatDate(r.periodEnd)} · {r.status === 'paid' ? 'Paid' : 'Approved'}</span>
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            )}
          </>
        )}
      </div>
    </PageContainer>
  );
}
