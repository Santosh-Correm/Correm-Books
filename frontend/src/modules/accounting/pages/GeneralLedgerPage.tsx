import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { DownloadIcon, PrintIcon, ReportsIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate } from '@/utils/dates';
import { dec } from '@/utils/money';
import { accountingApi, accountName, csvUrl, keys, normalSide, subtypeLabel, typeLabel, type GeneralLedgerQuery } from '../api';
import { AccountPicker } from '../components/AccountPicker';
import { LedgerTable } from '../components/LedgerTable';
import { PeriodInputs, useFinancialYear } from '../components/period';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** General ledger of one account for a period (GET /reports/general-ledger); state in the URL. */
export default function GeneralLedgerPage() {
  const { can } = useSession();
  const { fy, today } = useFinancialYear();
  const lp = useListParams(['accountId', 'from', 'to'], { pageSize: 50 });
  const accountId = lp.filters.accountId && UUID.test(lp.filters.accountId) ? lp.filters.accountId : undefined;
  const from = lp.filters.from && ISO.test(lp.filters.from) ? lp.filters.from : fy.from;
  const to = lp.filters.to && ISO.test(lp.filters.to) ? lp.filters.to : today;
  const validPeriod = from <= to;
  const query: GeneralLedgerQuery | undefined = accountId ? { accountId, from, to, page: lp.page, pageSize: lp.pageSize } : undefined;

  const gl = useQuery({
    queryKey: keys.generalLedger(query ?? { accountId: '' }),
    queryFn: ({ signal }) => accountingApi.generalLedger(query ?? { accountId: '' }, signal),
    enabled: !!query && validPeriod,
    placeholderData: keepPreviousData,
  });
  const account = useQuery({ queryKey: keys.account(accountId ?? ''), queryFn: ({ signal }) => accountingApi.getAccount(accountId ?? '', signal), enabled: !!accountId });
  const report = gl.data?.report;

  return (
    <PageContainer>
      <PageHeader
        title="General ledger"
        description="Every posting to one account for a period, with the opening balance, running balance and closing balance."
        breadcrumbs={[{ label: 'Accounting' }, { label: 'General ledger' }]}
        actions={
          <>
            <Button variant="outline" icon={<PrintIcon />} disabled={!report} onClick={() => { window.print(); }}>
              Print
            </Button>
            {can('reports', 'export') && accountId && validPeriod && (
              <Button variant="outline" asChild icon={<DownloadIcon />}>
                <a href={csvUrl('/api/v1/reports/general-ledger', { accountId, from, to })} download>
                  Download CSV
                </a>
              </Button>
            )}
          </>
        }
      />

      <Card className="mb-6 print-hidden">
        <CardBody className="flex flex-wrap items-end gap-4 pt-5">
          <div className="flex w-full max-w-sm flex-col gap-1.5">
            <Label htmlFor="gl-account" required>Account</Label>
            <AccountPicker
              id="gl-account"
              aria-required
              includeInactive
              value={accountId ?? null}
              selectedLabel={account.data ? accountName(account.data) : undefined}
              onChange={(v) => { lp.update({ accountId: v ?? undefined }); }}
            />
          </div>
          <PeriodInputs from={from} to={to} onChange={(p) => { lp.update({ from: p.from || undefined, to: p.to || undefined }); }} />
        </CardBody>
      </Card>

      {!accountId ? (
        <Card>
          <EmptyState icon={<ReportsIcon />} title="Choose an account" description="Pick an account above to see its postings for the period." />
        </Card>
      ) : !validPeriod ? null : gl.error ? (
        <Card><ErrorState error={gl.error} onRetry={() => void gl.refetch()} /></Card>
      ) : !report || !gl.data ? (
        <Card className="space-y-3 p-5"><Skeleton className="h-8 w-1/3" /><Skeleton className="h-40 w-full" /></Card>
      ) : (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <StatTile label={`Opening balance on ${formatDate(report.from)}`} value={<Money value={report.openingBalance} signed />} empty={dec(report.openingBalance).isZero()} />
            <StatTile label={`Closing balance on ${formatDate(report.to)}`} value={<Money value={report.closingBalance} signed />} empty={dec(report.closingBalance).isZero()} />
            <StatTile label="Postings in the period" value={String(report.total)} empty={report.total === 0} />
          </div>
          <Card>
            <CardHeader
              title={
                <Link to={`/accounting/chart-of-accounts/${report.account.id}`} className="hover:underline">
                  {accountName(report.account)}
                </Link>
              }
              description={`${typeLabel(report.account.type)} · ${subtypeLabel(report.account.subtype)} · ${formatDate(report.from)} to ${formatDate(report.to)} · balances on the ${normalSide(report.account.type) === 'Dr' ? 'debit' : 'credit'} side (negative = the other side)`}
            />
            <div aria-busy={gl.isFetching || undefined}>
              {gl.isPlaceholderData && <p role="status" className="px-5 pb-2 text-xs text-muted-foreground">Updating…</p>}
              <LedgerTable
                report={report}
                meta={gl.data.meta}
                onPageChange={(page) => { lp.update({ page }, false); }}
                onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
              />
            </div>
          </Card>
        </div>
      )}
    </PageContainer>
  );
}
