import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { EmptyState } from '@/components/feedback/states';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { AccountingIcon, BalanceIcon, ChevronRight, GstIcon, PurchasesIcon, ReceivablesIcon, SearchIcon } from '@/constants/icons';
import { CATEGORIES, REPORTS, type CategoryKey } from '../catalog';

const ICONS: Record<CategoryKey, typeof BalanceIcon> = {
  business: BalanceIcon,
  accountant: AccountingIcon,
  receivables: ReceivablesIcon,
  payables: PurchasesIcon,
  taxes: GstIcon,
};

/** Report centre (Zoho-style): the reports grouped by category, with a search. */
export default function ReportsCentrePage() {
  const { can } = useSession();
  const [search, setSearch] = useState('');
  const term = search.trim().toLowerCase();
  const visible = REPORTS.filter((r) => can(r.resource, 'view')).filter((r) => !term || `${r.title} ${r.description} ${r.keywords}`.toLowerCase().includes(term));
  const groups = CATEGORIES.map((c) => ({ ...c, reports: visible.filter((r) => r.category === c.key) })).filter((g) => g.reports.length > 0);

  return (
    <PageContainer>
      <PageHeader
        title="Reports"
        description="Financial statements and registers computed by the backend from your books. Open a report to choose dates, print it or download it."
      />
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full max-w-md">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" value={search} onChange={(e) => { setSearch(e.target.value); }} placeholder="Search reports, e.g. ledger, GST, ageing" aria-label="Search reports" className="pl-9" />
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {visible.length} {visible.length === 1 ? 'report' : 'reports'}
          {!can('reports', 'export') && ' · your role can view reports but not download them as CSV'}
        </p>
      </div>

      {groups.length === 0 ? (
        <Card>
          <EmptyState
            title="No report matches"
            description="Try another word, such as “profit”, “ledger” or “GST”."
            action={<Button variant="secondary" onClick={() => { setSearch(''); }}>Clear search</Button>}
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 2xl:grid-cols-3">
          {groups.map((g) => {
            const Icon = ICONS[g.key];
            return (
              <Card key={g.key}>
                <CardHeader
                  title={
                    <span className="flex items-center gap-2">
                      <Icon className="size-5 text-accent" aria-hidden="true" />
                      {g.label}
                    </span>
                  }
                  description={g.description}
                />
                <CardBody className="pb-3">
                  <ul className="-mx-2 divide-y divide-border">
                    {g.reports.map((r) => (
                      <li key={r.slug}>
                        <Link to={`/reports/${r.slug}`} className="group flex items-center gap-3 rounded-md px-2 py-3 hover:bg-surface-hover">
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium text-accent group-hover:underline">{r.title}</span>
                            <span className="mt-0.5 block text-[13px] text-muted-foreground">{r.description}</span>
                          </span>
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}
    </PageContainer>
  );
}
