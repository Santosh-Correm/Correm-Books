import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, unwrap, unwrapEmpty } from '@/api/client';
import type { components } from '@/api/schema';
import { useSession } from '@/app/providers/session';
import { AuditTrail } from '@/components/common/audit-trail';
import { DocumentTotals, LinesTable } from '@/components/common/document-lines';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { useGstStates } from '@/components/forms/entity-selects';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EditIcon, MoreIcon } from '@/constants/icons';
import { formatDate, formatDateTime } from '@/utils/dates';
import { describeFrequency, hasDueInvoice, scheduleSummary, type RecurringProfile } from '../recurring/recurring-model';

const BASE = '/sales/recurring-invoices';
type Pending = 'stop' | 'resume' | 'generate' | 'delete' | null;
type Outcome =
  | { what: 'stop'; profile: RecurringProfile }
  | { what: 'resume'; profile: RecurringProfile; before: string | null }
  | ({ what: 'generate' } & components['schemas']['RecurringInvoiceGeneration'])
  | { what: 'delete' };

/** One recurring invoice profile: schedule, last error, the invoices it made, its template and history. */
export default function RecurringInvoiceDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const states = useGstStates();
  const [tab, setTab] = useState('profile');
  const [pending, setPending] = useState<Pending>(null);
  const q = useQuery({ queryKey: ['recurring_invoice', id], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/recurring-invoices/{id}', { params: { path: { id } }, signal })) });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['recurring_invoice'] });
    void qc.invalidateQueries({ queryKey: ['invoice'] });
    void qc.invalidateQueries({ queryKey: ['party-transactions'] });
  };
  const act = useMutation({
    mutationFn: async ({ what, p }: { what: Exclude<Pending, null>; p: RecurringProfile }): Promise<Outcome> => {
      const req = { params: { path: { id: p.id } } };
      if (what === 'stop') return { what, profile: await unwrap(api.POST('/api/v1/recurring-invoices/{id}/stop', { ...req, body: { version: p.version } })) };
      if (what === 'resume') return { what, profile: await unwrap(api.POST('/api/v1/recurring-invoices/{id}/resume', { ...req, body: { version: p.version } })), before: p.lastRunDate };
      if (what === 'generate') return { what, ...(await unwrap(api.POST('/api/v1/recurring-invoices/{id}/generate', req))) };
      await unwrapEmpty(api.DELETE('/api/v1/recurring-invoices/{id}', req));
      return { what };
    },
    onSuccess: (r) => {
      setPending(null);
      refresh();
      if (r.what === 'delete') {
        notify.success('Recurring invoice deleted', 'The invoices it created are kept.');
        void navigate(BASE);
      } else if (r.what === 'stop') {
        notify.success('Recurring invoice stopped');
      } else if (r.what === 'resume') {
        const made = r.profile.lastRunDate !== null && r.profile.lastRunDate !== r.before;
        notify.success(r.profile.status === 'expired' ? 'Resumed, but no invoices are left in the schedule' : 'Recurring invoice resumed', made ? 'The invoice due today was created.' : undefined);
      } else {
        const drafts = r.created.filter((c) => c.status !== 'approved').length;
        const note = drafts === 0 ? ' (approved)' : r.profile.autoApprove ? ' — some stayed drafts, see the profile' : ' (drafts)';
        notify.success(`${String(r.created.length)} invoice${r.created.length === 1 ? '' : 's'} created`, `${r.created.map((c) => c.invoiceNumber).join(', ')}${note}`);
      }
    },
    onError: (e, v) => {
      setPending(null);
      refresh();
      notify.error(e, v.what === 'generate' ? 'No invoices were created' : `Could not ${v.what} the recurring invoice`);
    },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const p = q.data;
  const due = hasDueInvoice(p);
  const stateName = states.data?.find((s) => s.code === p.placeOfSupply)?.name;
  const run = (what: Exclude<Pending, null>) => { act.mutate({ what, p }); };
  const busy = (what: Pending) => act.isPending && act.variables.what === what;
  const more = [
    ...(can('sales', 'create') ? [{ key: 'clone', label: 'Clone', danger: false, onSelect: () => void navigate(`${BASE}/new?cloneFrom=${p.id}`) }] : []),
    ...(can('sales', 'delete') ? [{ key: 'delete', label: 'Delete', danger: true, onSelect: () => { setPending('delete'); } }] : []),
  ];

  return (
    <PageContainer>
      <PageHeader
        title={p.profileName}
        documentTitle={`${p.profileName} · Recurring invoices`}
        breadcrumbs={[{ label: 'Recurring invoices', to: BASE }, { label: p.profileName }]}
        status={<StatusBadge status={p.status} />}
        description={
          <>
            <Link to={`/customers/${p.customer.id}`} className="hover:underline">{p.customer.displayName}</Link>
            <span aria-hidden="true"> · </span>
            <span>{scheduleSummary(p)}</span>
          </>
        }
        actions={
          <>
            {can('sales', 'edit') && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`${BASE}/${p.id}/edit`}>Edit</Link>
              </Button>
            )}
            {due && can('sales', 'create') && <Button variant="primary" loading={busy('generate')} onClick={() => { setPending('generate'); }}>Create due invoices now</Button>}
            {p.status === 'active' && can('sales', 'edit') && <Button variant="outline" loading={busy('stop')} onClick={() => { setPending('stop'); }}>Stop</Button>}
            {p.status === 'stopped' && can('sales', 'edit') && (!p.autoApprove || can('sales', 'approve')) && <Button variant="primary" loading={busy('resume')} onClick={() => { setPending('resume'); }}>Resume</Button>}
            {more.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {more.map((m, i) => (
                    <span key={m.key}>
                      {m.danger && i > 0 && <DropdownMenuSeparator />}
                      <DropdownMenuItem destructive={m.danger} onSelect={m.onSelect}>{m.label}</DropdownMenuItem>
                    </span>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      {p.lastError && (
        <InlineAlert tone="danger" title="The last invoice needs attention" className="mb-6">
          {p.lastError}
          {p.lastErrorAt && <span className="mt-1 block text-xs">Recorded {formatDateTime(p.lastErrorAt)}. {p.status === 'active' ? 'CORREM BOOKS tries again on its next run; fix the cause (for example reactivate the customer) or use “Create due invoices now”.' : ''}</span>}
        </InlineAlert>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Recurring invoice sections">
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="invoices">Invoices ({String(p.runCount)})</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="profile">
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="space-y-6">
              <Card>
                <CardHeader title="Invoice template" description="Every invoice is made from these lines; amounts are recalculated on the server for each invoice." />
                <div className="-mx-px">
                  <LinesTable lines={p.lines} caption="Template lines" />
                </div>
                <CardBody className="border-t border-border">
                  <DocumentTotals totals={p} />
                  <p className="mt-2 text-right text-xs text-muted-foreground">
                    {p.supplyType === 'intra_state' ? 'Intra-state supply' : 'Inter-state supply'}
                    {p.taxInclusive ? ' · rates include GST' : ''}
                  </p>
                </CardBody>
              </Card>
              {(p.notes ?? p.terms) && (
                <Card>
                  <CardHeader title="Notes" />
                  <CardBody>
                    <DescriptionList items={[{ label: 'Customer notes', value: p.notes ? <span className="whitespace-pre-line">{p.notes}</span> : null }, { label: 'Terms and conditions', value: p.terms ? <span className="whitespace-pre-line">{p.terms}</span> : 'Organisation default' }]} />
                  </CardBody>
                </Card>
              )}
            </div>
            <aside className="space-y-6">
              <Card>
                <CardHeader title="Schedule" />
                <CardBody>
                  <DescriptionList
                    columns={1}
                    items={[
                      { label: 'Repeats', value: describeFrequency(p.frequencyUnit, p.frequencyInterval) },
                      { label: 'Next invoice', value: p.status === 'active' && p.nextRunDate ? formatDate(p.nextRunDate) : p.status === 'stopped' ? 'Stopped' : 'None (expired)' },
                      { label: 'Last invoice', value: p.lastRunDate ? formatDate(p.lastRunDate) : 'Not yet' },
                      { label: 'Start date', value: formatDate(p.startDate) },
                      { label: 'End date', value: p.endDate ? formatDate(p.endDate) : 'Never expires' },
                      { label: 'Create invoices as', value: p.autoApprove ? 'Approved (posted automatically)' : 'Draft (review before sending)' },
                      { label: 'Payment terms', value: p.paymentTermDays === null ? 'Customer’s default terms' : `Net ${String(p.paymentTermDays)} days` },
                      { label: 'Place of supply', value: `${p.placeOfSupply}${stateName ? ` · ${stateName}` : ''}` },
                      { label: 'Order number', value: p.orderNumber },
                      { label: 'Amount per invoice', value: <Money value={p.total} /> },
                      ...(p.stoppedAt ? [{ label: 'Stopped', value: formatDateTime(p.stoppedAt) }] : []),
                    ]}
                  />
                </CardBody>
              </Card>
            </aside>
          </div>
        </TabsContent>

        <TabsContent value="invoices">
          <Card>
            <CardHeader title="Invoices created" description={p.runCount > p.runs.length ? `The latest ${String(p.runs.length)} of ${String(p.runCount)}.` : 'Every invoice this profile has created, newest first.'} />
            {p.runs.length === 0 ? (
              <CardBody><p className="text-sm text-muted-foreground">No invoices yet. {p.nextRunDate && p.status === 'active' ? `The first one is due on ${formatDate(p.nextRunDate)}.` : ''}</p></CardBody>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">Invoices created by this profile</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground uppercase">
                      <th scope="col" className="px-4 py-2 font-medium">Invoice date</th>
                      <th scope="col" className="px-4 py-2 font-medium">Invoice</th>
                      <th scope="col" className="px-4 py-2 font-medium">Created</th>
                      <th scope="col" className="px-4 py-2 font-medium">Status</th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.runs.map((r) => (
                      <tr key={r.id} className="border-b border-border last:border-0">
                        <td className="px-4 py-2">{formatDate(r.invoice?.invoiceDate ?? r.occurrenceDate)}</td>
                        <td className="px-4 py-2">
                          {r.invoice ? <Link to={`/sales/invoices/${r.invoice.id}`} className="font-medium text-accent hover:underline">{r.invoice.invoiceNumber}</Link> : <span className="text-muted-foreground">Draft deleted</span>}
                        </td>
                        <td className="px-4 py-2 text-foreground-secondary">{r.createdByType === 'system' ? 'On schedule' : 'By a person'}</td>
                        <td className="px-4 py-2">{r.invoice ? <StatusBadge status={r.invoice.status} /> : <span className="text-muted-foreground">—</span>}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{r.invoice ? <Money value={r.invoice.total} /> : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType="recurring_invoice" entityId={p.id} />}</TabsContent>
      </Tabs>

      <ConfirmDialog
        open={pending === 'stop'}
        onOpenChange={(o) => { if (!o) setPending(null); }}
        title="Stop this recurring invoice?"
        description="No invoices are created until you resume it. Invoices already created are not changed."
        confirmLabel="Stop"
        tone="primary"
        pending={busy('stop')}
        onConfirm={() => { run('stop'); }}
      />
      <ConfirmDialog
        open={pending === 'resume'}
        onOpenChange={(o) => { if (!o) setPending(null); }}
        title="Resume this recurring invoice?"
        description="Invoices restart from today: dates missed while it was stopped are skipped. If an invoice is due today it is created right away."
        confirmLabel="Resume"
        tone="primary"
        pending={busy('resume')}
        onConfirm={() => { run('resume'); }}
      />
      <ConfirmDialog
        open={pending === 'generate'}
        onOpenChange={(o) => { if (!o) setPending(null); }}
        title="Create the invoices that are due?"
        description={`Every invoice dated today or earlier that has not been created yet is created now${p.autoApprove ? ' and approved (posted to the books)' : ' as a draft'}. Each date is invoiced only once.`}
        confirmLabel="Create invoices"
        tone="primary"
        pending={busy('generate')}
        onConfirm={() => { run('generate'); }}
      />
      <ConfirmDialog
        open={pending === 'delete'}
        onOpenChange={(o) => { if (!o) setPending(null); }}
        title="Delete this recurring invoice?"
        description="The profile and its schedule are removed. Invoices it already created are kept."
        confirmLabel="Delete"
        pending={busy('delete')}
        onConfirm={() => { run('delete'); }}
      />
    </PageContainer>
  );
}
