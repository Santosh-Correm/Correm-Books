import { useIsFetching } from '@tanstack/react-query';
import { useSession } from '@/app/providers/session';
import { AccessDenied, InlineAlert } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody } from '@/components/ui/card';
import { DownloadIcon, PrintIcon } from '@/constants/icons';
import { csvHref, useGeneralLedger } from '../api';
import type { ReportDef } from '../catalog';
import { useReportPreferences } from '../preferences';
import { csvParams, useReportParams } from '../use-report-params';
import { GeneralLedgerView, TrialBalanceView } from './accountant-reports';
import { BalanceSheetView, CashFlowView, ProfitAndLossView } from './financial-statements';
import { GstSummaryView } from './gst-summary';
import { AgeingView, PartyBalancesView, PartyRegisterView } from './party-reports';
import { PrintStyles } from './print-styles';
import { ReportFilters } from './ReportFilters';
import type { ViewProps } from './view-props';

function ReportBody({ def, onPage, ...v }: ViewProps & { def: ReportDef; onPage: (page: number, pageSize?: number) => void }) {
  switch (def.slug) {
    case 'profit-and-loss':
      return <ProfitAndLossView {...v} />;
    case 'balance-sheet':
      return <BalanceSheetView {...v} />;
    case 'cash-flow':
      return <CashFlowView {...v} />;
    case 'trial-balance':
      return <TrialBalanceView {...v} />;
    case 'general-ledger':
      return <GeneralLedgerView {...v} onPage={onPage} />;
    case 'receivables-ageing':
      return <AgeingView side="customer" {...v} />;
    case 'payables-ageing':
      return <AgeingView side="vendor" {...v} />;
    case 'customer-balances':
      return <PartyBalancesView side="customer" {...v} />;
    case 'vendor-balances':
      return <PartyBalancesView side="vendor" {...v} />;
    case 'sales-by-customer':
      return <PartyRegisterView side="customer" {...v} />;
    case 'purchases-by-vendor':
      return <PartyRegisterView side="vendor" {...v} />;
    case 'gst-summary':
      return <GstSummaryView {...v} />;
  }
}

/**
 * One report: filters (kept in the URL), print, CSV download (with the export
 * permission) and the statement. Every figure comes from the report endpoint.
 */
export function ReportScreen({ def }: { def: ReportDef }) {
  const { me, can } = useSession();
  const { showAccountCodes } = useReportPreferences();
  const p = useReportParams(def);
  const enabled = p.ready && !p.problem;
  const fetching = useIsFetching({ queryKey: ['reports', def.slug] }) > 0;
  const a = p.applied;
  const isLedger = def.kind === 'ledger';
  // Same query (and cache entry) as the ledger view; gives the account's name to the picker.
  const ledger = useGeneralLedger({ accountId: a.accountId, from: a.from, to: a.to, page: a.page, pageSize: a.pageSize }, isLedger && enabled && !!a.accountId);
  const account = ledger.data?.ledger.account;
  const canRun = enabled && (!isLedger || !!a.accountId);

  if (!can(def.resource, 'view')) {
    return (
      <PageContainer>
        <PageHeader title={def.title} breadcrumbs={[{ label: 'Reports', to: '/reports' }, { label: def.title }]} />
        <Card>
          <AccessDenied />
        </Card>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PrintStyles />
      <PageHeader
        title={def.title}
        description={def.description}
        breadcrumbs={[{ label: 'Reports', to: '/reports' }, { label: def.title }]}
        actions={
          <>
            <Button variant="secondary" icon={<PrintIcon />} onClick={() => { window.print(); }} disabled={!canRun}>
              Print
            </Button>
            {can(def.resource, 'export') && canRun && (
              <Button asChild variant="secondary" icon={<DownloadIcon />}>
                <a href={csvHref(def.slug, csvParams(def, a))} download>
                  Download CSV
                </a>
              </Button>
            )}
          </>
        }
      />
      {/* Re-created when the applied filters change, from the URL or when the saved
          default period arrives after the first render, so the bar never shows stale dates. */}
      <ReportFilters
        key={`${p.urlKey}|${p.draft.preset}|${p.draft.from}|${p.draft.to}|${p.draft.asOf}`}
        def={def}
        initial={p.draft}
        fyStartMonth={p.fyStartMonth}
        accountLabel={account ? (account.code ? `${account.code} · ${account.name}` : account.name) : undefined}
        onApply={p.apply}
        fetching={fetching}
      />
      {p.problem ? (
        <Card>
          <CardBody className="pt-5">
            <InlineAlert tone="danger" title="This report cannot run with these filters">
              {p.problem} Change the filters above and choose Run report.
            </InlineAlert>
          </CardBody>
        </Card>
      ) : (
        <ReportBody def={def} applied={a} enabled={enabled} showCodes={showAccountCodes} organisation={me.organisation.name} title={def.title} onPage={p.setPage} />
      )}
    </PageContainer>
  );
}
