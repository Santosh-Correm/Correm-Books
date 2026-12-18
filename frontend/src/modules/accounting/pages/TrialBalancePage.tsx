import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Fragment } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { LedgerAmount, Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { DownloadIcon, PrintIcon, ReportsIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate, todayIso } from '@/utils/dates';
import { ACCOUNT_TYPES, accountingApi, csvUrl, keys, subtypeLabel, typeLabel } from '../api';
import { LedgerCheckCard } from '../components/LedgerCheckCard';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Trial balance as of a date (GET /reports/trial-balance). Totals and the balanced flag come from the server. */
export default function TrialBalancePage() {
  const { can } = useSession();
  const lp = useListParams(['asOf']);
  const asOf = lp.filters.asOf && ISO.test(lp.filters.asOf) ? lp.filters.asOf : todayIso();
  const q = useQuery({ queryKey: keys.trialBalance(asOf), queryFn: ({ signal }) => accountingApi.trialBalance(asOf, signal), placeholderData: keepPreviousData });
  const tb = q.data;
  const order = (t: string) => {
    const i = ACCOUNT_TYPES.findIndex((x) => x.value === t);
    return i === -1 ? ACCOUNT_TYPES.length : i;
  };
  const types = tb ? [...new Set(tb.rows.map((r) => r.type))].sort((a, b) => order(a) - order(b)) : [];

  return (
    <PageContainer>
      <PageHeader
        title="Trial balance"
        description={`Net balance of every account as of ${formatDate(asOf)}.`}
        breadcrumbs={[{ label: 'Accounting' }, { label: 'Trial balance' }]}
        status={tb && <StatusBadge status={tb.balanced ? 'active' : 'overdue'} label={tb.balanced ? 'Balanced' : 'Not balanced'} />}
        actions={
          <>
            <Button variant="outline" icon={<PrintIcon />} disabled={!tb} onClick={() => { window.print(); }}>
              Print
            </Button>
            {can('reports', 'export') && (
              <Button variant="outline" asChild icon={<DownloadIcon />}>
                <a href={csvUrl('/api/v1/reports/trial-balance', { asOf })} download>
                  Download CSV
                </a>
              </Button>
            )}
          </>
        }
      />

      <Card className="mb-6 print-hidden">
        <CardBody className="flex flex-wrap items-end gap-4 pt-5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="tb-as-of">As of</Label>
            <Input id="tb-as-of" type="date" value={asOf} className="w-44" onChange={(e) => { lp.update({ asOf: e.target.value || undefined }); }} />
          </div>
          <Button variant="ghost" size="sm" onClick={() => { lp.update({ asOf: undefined }); }}>
            Today
          </Button>
        </CardBody>
      </Card>

      {q.error ? (
        <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>
      ) : !tb ? (
        <Card className="space-y-3 p-5"><Skeleton className="h-8 w-1/3" /><Skeleton className="h-64 w-full" /></Card>
      ) : (
        <Card aria-busy={q.isFetching || undefined}>
          <CardHeader action={q.isPlaceholderData ? <span role="status" className="text-xs text-muted-foreground">Updating…</span> : undefined} title={`As of ${formatDate(tb.asOf)}`} description={`${String(tb.rows.length)} account${tb.rows.length === 1 ? '' : 's'} with a balance. Choose an account to open its general ledger.`} />
          {tb.rows.length === 0 ? (
            <EmptyState icon={<ReportsIcon />} title="No balances on this date" description="Nothing has been posted to the ledger up to this date." />
          ) : (
            <Table caption={`Trial balance as of ${formatDate(tb.asOf)}`}>
              <THead>
                <TR>
                  <TH className="w-28">Code</TH>
                  <TH>Account</TH>
                  <TH>Account type</TH>
                  <TH numeric>Debit</TH>
                  <TH numeric>Credit</TH>
                </TR>
              </THead>
              <TBody>
                {types.map((t) => (
                  <Fragment key={t}>
                    <TR className="bg-surface-muted/60">
                      <TH scope="colgroup" colSpan={5} className="h-8 text-foreground">
                        {ACCOUNT_TYPES.find((x) => x.value === t)?.plural ?? typeLabel(t)}
                      </TH>
                    </TR>
                    {tb.rows.filter((r) => r.type === t).map((r) => (
                      <TR key={r.accountId}>
                        <TD className="font-mono text-xs text-muted-foreground">{r.code ?? '—'}</TD>
                        <TD>
                          {can('reports', 'view') ? (
                            <Link to={`/accounting/general-ledger?accountId=${r.accountId}&to=${tb.asOf}`} className="font-medium text-accent hover:underline">
                              {r.name}
                            </Link>
                          ) : (
                            r.name
                          )}
                        </TD>
                        <TD className="text-foreground-secondary">{subtypeLabel(r.subtype)}</TD>
                        <TD numeric><LedgerAmount value={r.debit} /></TD>
                        <TD numeric><LedgerAmount value={r.credit} /></TD>
                      </TR>
                    ))}
                  </Fragment>
                ))}
              </TBody>
              <TFoot>
                <TR>
                  <TD colSpan={3}>Total</TD>
                  <TD numeric><Money value={tb.totalDebit} /></TD>
                  <TD numeric><Money value={tb.totalCredit} /></TD>
                </TR>
              </TFoot>
            </Table>
          )}
          {!tb.balanced && (
            <p role="alert" className="border-t border-border px-5 py-3 text-sm text-danger">
              Total debits and credits differ. Run the ledger check below and ask an administrator to investigate before relying on reports.
            </p>
          )}
        </Card>
      )}

      <div className="mt-6 print-hidden">
        <LedgerCheckCard />
      </div>
    </PageContainer>
  );
}
