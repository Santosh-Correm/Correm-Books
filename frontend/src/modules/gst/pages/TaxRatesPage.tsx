import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSession } from '@/app/providers/session';
import { TableFilter } from '@/components/data-display/data-table';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { PageContainer, PageHeader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { AddIcon, EditIcon, GstIcon, MoreIcon } from '@/constants/icons';
import { useListParams } from '@/hooks/use-list-params';
import { cn } from '@/utils/cn';
import { formatPercent } from '@/utils/money';
import { gstApi, keys, kindLabel, TAX_KINDS, type TaxRate } from '../api';
import { TaxRateDialog } from '../components/TaxRateDialog';

const STATUS_OPTIONS = [
  { value: 'active', label: 'Active rates' },
  { value: 'inactive', label: 'Inactive rates' },
  { value: 'all', label: 'All rates' },
];

/** Tax rate master (GET/POST/PUT /tax-rates). There is no delete: unused rates are deactivated. */
export default function TaxRatesPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const lp = useListParams(['status', 'kind']);
  const status = lp.filters.status ?? 'all';
  const kind = lp.filters.kind;
  const q = useQuery({ queryKey: keys.taxRateList, queryFn: ({ signal }) => gstApi.listTaxRates(signal) });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<TaxRate | null>(null);
  const [toggling, setToggling] = useState<TaxRate | null>(null);

  const toggle = useMutation({
    mutationFn: (t: TaxRate) => gstApi.updateTaxRate(t.id, { isActive: !t.isActive }),
    onSuccess: (t) => {
      void qc.invalidateQueries({ queryKey: keys.taxRates });
      notify.success(t.isActive ? 'Tax rate marked active' : 'Tax rate marked inactive', t.name);
      setToggling(null);
    },
    onError: (e) => { notify.error(e, 'Could not change the status'); setToggling(null); },
  });

  const rows = (q.data ?? []).filter((t) => (status === 'all' || (status === 'active') === t.isActive) && (!kind || t.kind === kind));
  const filtered = status !== 'all' || !!kind;
  const canEdit = can('gst', 'edit');

  return (
    <PageContainer>
      <PageHeader
        title="Tax rates"
        description="GST rates and non-taxable categories used on invoices, bills and expenses."
        breadcrumbs={[{ label: 'GST & Tax', to: '/gst' }, { label: 'Tax rates' }]}
        actions={
          can('gst', 'create') && (
            <Button icon={<AddIcon />} onClick={() => { setCreating(true); }}>
              New tax rate
            </Button>
          )
        }
      />

      <div className="rounded-lg border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <TableFilter label="Status" value={status} includeAll={false} options={STATUS_OPTIONS} onChange={(v) => { lp.update({ status: v === 'all' ? undefined : v }); }} />
          <TableFilter label="Kind" value={kind} options={TAX_KINDS.map((k) => ({ value: k.value, label: k.label }))} onChange={(v) => { lp.update({ kind: v }); }} />
          {filtered && (
            <Button variant="ghost" size="sm" onClick={lp.reset}>
              Clear filters
            </Button>
          )}
          <p className="ml-auto text-[13px] text-muted-foreground" aria-live="polite">
            {q.data ? `${String(rows.length)} of ${String(q.data.length)} rates` : ''}
          </p>
        </div>
        {q.error ? (
          <ErrorState error={q.error} onRetry={() => void q.refetch()} />
        ) : q.isPending ? (
          <div className="space-y-3 p-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-6 w-full" />)}</div>
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState title="No tax rates match" description="Clear the filters to see every rate." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={<GstIcon />} title="No tax rates yet" description="The standard GST rates are added with the organisation." />
          )
        ) : (
          <Table caption="Tax rates">
            <THead>
              <TR>
                <TH>Name</TH>
                <TH>Kind</TH>
                <TH numeric>Rate</TH>
                <TH>Status</TH>
                {canEdit && <TH className="w-14"><span className="sr-only">Actions</span></TH>}
              </TR>
            </THead>
            <TBody>
              {rows.map((t) => (
                <TR key={t.id} className={cn('hover:bg-surface-muted', !t.isActive && 'text-muted-foreground')}>
                  <TD className="font-medium">{t.name}</TD>
                  <TD>{kindLabel(t.kind)}</TD>
                  <TD numeric>{formatPercent(t.ratePercent)}</TD>
                  <TD><StatusBadge status={t.isActive ? 'active' : 'inactive'} /></TD>
                  {canEdit && (
                    <TD className="py-1.5 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${t.name}`}>
                            <MoreIcon aria-hidden="true" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          <DropdownMenuLabel>{t.name}</DropdownMenuLabel>
                          <DropdownMenuItem onSelect={() => { setEditing(t); }}>
                            <EditIcon aria-hidden="true" /> Edit
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => { setToggling(t); }}>{t.isActive ? 'Mark as inactive' : 'Mark as active'}</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TD>
                  )}
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </div>
      <p className="mt-3 text-[13px] text-muted-foreground">
        Documents keep the rate they were issued with. To change the percentage of a rate already in use, add a new rate and mark the old one inactive.
      </p>

      <TaxRateDialog open={creating} onOpenChange={setCreating} />
      <TaxRateDialog open={!!editing} onOpenChange={(o) => { if (!o) setEditing(null); }} rate={editing ?? undefined} />
      <ConfirmDialog
        open={!!toggling}
        onOpenChange={(o) => { if (!o) setToggling(null); }}
        title={toggling ? (toggling.isActive ? `Mark ${toggling.name} as inactive?` : `Mark ${toggling.name} as active?`) : ''}
        description={toggling?.isActive ? 'Inactive rates cannot be chosen on new documents. Documents already issued keep their tax.' : 'The rate can be chosen on new documents again.'}
        confirmLabel={toggling?.isActive ? 'Mark inactive' : 'Mark active'}
        tone="primary"
        pending={toggle.isPending}
        onConfirm={() => { if (toggling) toggle.mutate(toggling); }}
      />
    </PageContainer>
  );
}
