import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, unwrap, unwrapEmpty } from '@/api/client';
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
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EditIcon, MoreIcon } from '@/constants/icons';
import { formatDate, formatDateTime, todayIso } from '@/utils/dates';
import { hasDueBill, placeholderBillNumber, scheduleSummary, type RecurringBill } from '../recurring/recurring-bill-model';

const BASE = '/purchases/recurring-bills';
type Pending = 'stop' | 'resume' | 'generate' | 'delete' | null;
type Done = { what: Exclude<Pending, null>; profile: RecurringBill | null; bills: { billNumber: string; status: string }[]; error: string | null };

/** One recurring bill profile: schedule, last error, the bills it made, its template and history. */
export default function RecurringBillDetailPage() {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const states = useGstStates();
  const [tab, setTab] = useState('profile');
  const [pending, setPending] = useState<Pending>(null);
  const q = useQuery({ queryKey: ['recurring_bill', id], queryFn: ({ signal }) => unwrap(api.GET('/api/v1/recurring-bills/{id}', { params: { path: { id } }, signal })) });

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['recurring_bill'] });
    void qc.invalidateQueries({ queryKey: ['bill'] });
    void qc.invalidateQueries({ queryKey: ['party-transactions'] });
  };
  const act = useMutation({
    mutationFn: async ({ what, p }: { what: Exclude<Pending, null>; p: RecurringBill }): Promise<Done> => {
      const req = { params: { path: { id: p.id } } };
      if (what === 'stop') return { what, profile: await unwrap(api.POST('/api/v1/recurring-bills/{id}/stop', { ...req, body: { version: p.version } })), bills: [], error: null };
      if (what === 'resume') return { what, profile: await unwrap(api.POST('/api/v1/recurring-bills/{id}/resume', { ...req, body: { version: p.version } })), bills: [], error: null };
      if (what === 'generate') {
        const r = await unwrap(api.POST('/api/v1/recurring-bills/{id}/generate', req));
        return { what, profile: r.profile, bills: r.bills, error: r.error };
      }
      await unwrapEmpty(api.DELETE('/api/v1/recurring-bills/{id}', req));
      return { what, profile: null, bills: [], error: null };
    },
    onSuccess: ({ what, profile, bills, error }) => {
      setPending(null);
      refresh();
      if (what === 'delete') {
        notify.success('Recurring bill deleted', 'The bills it created are kept.');
        void navigate(BASE);
        return;
      }
      if (what === 'stop') notify.success('Recurring bill stopped');
      if (what === 'resume') {
        const made = profile && profile.lastRunDate && q.data && profile.lastRunDate !== q.data.lastRunDate;
        notify.success(profile?.status === 'expired' ? 'Resumed, but no bills are left in the schedule' : 'Recurring bill resumed', made ? 'The bill due today was created.' : undefined);
        if (profile?.lastError && profile.lastError !== q.data?.lastError) notify.error(new Error(profile.lastError), 'The bill due today needs attention');
      }
      if (what === 'generate') {
        if (bills.length > 0) {
          const drafts = bills.filter((b) => b.status === 'draft').length;
          notify.success(
            `${String(bills.length)} bill${bills.length === 1 ? '' : 's'} created`,
            `${bills.map((b) => b.billNumber).join(', ')}${drafts === 0 ? ' (open, approved)' : drafts === bills.length ? ' (drafts)' : ' (some stayed drafts)'}`,
          );
        }
        if (error) notify.error(new Error(error), bills.length > 0 ? 'Not every bill went through' : 'No bills were created');
      }
    },
    onError: (e, v) => {
      setPending(null);
      refresh();
      notify.error(e, v.what === 'generate' ? 'No bills were created' : `Could not ${v.what} the recurring bill`);
    },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const p = q.data;
  const today = todayIso();
  const due = hasDueBill(p, today);
  const stateName = states.data?.find((s) => s.code === p.sourceOfSupply)?.name;
  const run = (what: Exclude<Pending, null>) => { act.mutate({ what, p }); };
  const busy = (what: Pending) => act.isPending && act.variables.what === what;
  const more = [
    ...(can('purchases', 'create') ? [{ key: 'clone', label: 'Clone', danger: false, onSelect: () => void navigate(`${BASE}/new?cloneFrom=${p.id}`) }] : []),
    ...(can('purchases', 'delete') ? [{ key: 'delete', label: 'Delete', danger: true, onSelect: () => { setPending('delete'); } }] : []),
  ];

  return (
    <PageContainer>
      <PageHeader
        title={p.profileName}
        documentTitle={`${p.profileName} · Recurring bills`}
        breadcrumbs={[{ label: 'Recurring bills', to: BASE }, { label: p.profileName }]}
        status={<StatusBadge status={p.status} />}
        description={
          <>
            <Link to={`/vendors/${p.vendor.id}`} className="hover:underline">{p.vendor.displayName}</Link>
            <span aria-hidden="true"> · </span>
            <span>{scheduleSummary(p)}</span>
          </>
        }
        actions={
          <>
            {can('purchases', 'edit') && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`${BASE}/${p.id}/edit`}>Edit</Link>
              </Button>
            )}
            {due && can('purchases', 'create') && <Button variant="primary" loading={busy('generate')} onClick={() => { setPending('generate'); }}>Create due bills now</Button>}
            {p.status === 'active' && can('purchases', 'edit') && <Button variant="outline" loading={busy('stop')} onClick={() => { setPending('stop'); }}>Stop</Button>}
            {p.status === 'stopped' && can('purchases', 'edit') && (!p.autoApprove || can('purchases', 'approve')) && <Button variant="primary" loading={busy('resume')} onClick={() => { setPending('resume'); }}>Resume</Button>}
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
        <InlineAlert tone="danger" title="The last bill needs attention" className="mb-6">
          {p.lastError}
          {p.lastErrorAt && (
            <span className="mt-1 block text-xs">
              Recorded {formatDateTime(p.lastErrorAt)}. {p.status === 'active' ? 'CORREM BOOKS tries again on its next run; fix the cause (for example reactivate the vendor or approve the draft bill) or use “Create due bills now”.' : ''}
            </span>
          )}
        </InlineAlert>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Recurring bill sections">
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="bills">Bills ({String(p.runCount)})</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="profile">
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
            <div className="space-y-6">
              <Card>
                <CardHeader title="Bill template" description="Every bill is made from these lines; amounts are recalculated on the server for each bill." />
                <div className="-mx-px">
                  <LinesTable lines={p.lines} caption="Template lines" />
                </div>
                <CardBody className="border-t border-border">
                  <DocumentTotals totals={p} />
                  <p className="mt-2 text-right text-xs text-muted-foreground">
                    {p.supplyType === 'intra_state' ? 'Intra-state supply' : 'Inter-state supply'}
                    {p.taxInclusive ? ' · rates include GST' : ''}
                    {p.reverseCharge ? ' · tax payable on reverse charge' : ''}
                  </p>
                </CardBody>
              </Card>
              <InlineAlert tone="info" title="Bills this profile creates">
                <span className="mb-1 block font-medium">
                  {p.autoApprove ? 'Bills are created as Open (approved): each is posted to the books when it is created.' : 'Bills are created as Drafts: review and approve each one to post it.'}
                </span>
                The vendor’s own bill number is not known in advance, so each bill is numbered <span className="font-mono">{placeholderBillNumber(p.profileNumber, p.nextRunDate ?? today)}</span> (profile number and bill date).{' '}
                {p.autoApprove
                  ? 'Open bills keep this number (an approved bill cannot be edited); create drafts instead if you want to enter the vendor’s number before approving.'
                  : 'Replace it with the vendor’s number while the bill is a draft.'}
              </InlineAlert>
              {p.notes && (
                <Card>
                  <CardHeader title="Notes" />
                  <CardBody>
                    <p className="text-sm whitespace-pre-line text-foreground-secondary">{p.notes}</p>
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
                      { label: 'Profile number', value: p.profileNumber },
                      { label: 'Repeats', value: p.schedule },
                      { label: 'Next bill', value: p.status === 'active' && p.nextRunDate ? formatDate(p.nextRunDate) : p.status === 'stopped' ? 'Stopped' : 'None (expired)' },
                      { label: 'Last bill', value: p.lastRunDate ? formatDate(p.lastRunDate) : 'Not yet' },
                      { label: 'Start date', value: formatDate(p.startDate) },
                      { label: 'End date', value: p.endDate ? formatDate(p.endDate) : 'Never expires' },
                      { label: 'Create bills as', value: p.autoApprove ? 'Open (approved and posted)' : 'Drafts (review before approving)' },
                      { label: 'Payment terms', value: p.paymentTermDays === null ? 'Vendor’s default terms' : `Net ${String(p.paymentTermDays)} days` },
                      { label: 'Source of supply', value: `${p.sourceOfSupply}${stateName ? ` · ${stateName}` : ''}` },
                      { label: 'Order number', value: p.orderNumber },
                      { label: 'Amount per bill', value: <Money value={p.total} /> },
                      ...(p.stoppedAt ? [{ label: 'Stopped', value: formatDateTime(p.stoppedAt) }] : []),
                    ]}
                  />
                </CardBody>
              </Card>
            </aside>
          </div>
        </TabsContent>

        <TabsContent value="bills">
          <Card>
            <CardHeader title="Bills created" description={p.runCount > p.runs.length ? `The latest ${String(p.runs.length)} of ${String(p.runCount)}.` : 'Every bill this profile has created, newest first.'} />
            {p.runs.length === 0 ? (
              <CardBody><p className="text-sm text-muted-foreground">No bills yet. {p.nextRunDate && p.status === 'active' ? `The first one is due on ${formatDate(p.nextRunDate)}.` : ''}</p></CardBody>
            ) : (
              <CardBody className="px-0 pb-0">
                <Table caption="Bills created by this profile">
                  <THead>
                    <TR>
                      <TH>Bill date</TH>
                      <TH>Bill</TH>
                      <TH>Created</TH>
                      <TH>Status</TH>
                      <TH numeric>Amount</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {p.runs.map((r) => (
                      <TR key={r.occurrenceDate}>
                        <TD>{formatDate(r.bill?.billDate ?? r.occurrenceDate)}</TD>
                        <TD>{r.bill ? <Link to={`/purchases/bills/${r.bill.id}`} className="font-medium text-accent hover:underline">{r.bill.billNumber}</Link> : <span className="text-muted-foreground">Draft deleted</span>}</TD>
                        <TD className="text-foreground-secondary">{r.createdByType === 'system' ? 'On schedule' : 'By a person'}</TD>
                        <TD>{r.bill ? <StatusBadge status={r.bill.status} /> : <span className="text-muted-foreground">—</span>}</TD>
                        <TD numeric>{r.bill ? <Money value={r.bill.total} /> : '—'}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </CardBody>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType="recurring_bill" entityId={p.id} />}</TabsContent>
      </Tabs>

      <ConfirmDialog
        open={pending === 'stop'}
        onOpenChange={(o) => { if (!o) setPending(null); }}
        title="Stop this recurring bill?"
        description="No bills are created until you resume it. Bills already created are not changed."
        confirmLabel="Stop"
        tone="primary"
        pending={busy('stop')}
        onConfirm={() => { run('stop'); }}
      />
      <ConfirmDialog
        open={pending === 'resume'}
        onOpenChange={(o) => { if (!o) setPending(null); }}
        title="Resume this recurring bill?"
        description="Bills restart from today: dates missed while it was stopped are skipped. If a bill is due today it is created right away."
        confirmLabel="Resume"
        tone="primary"
        pending={busy('resume')}
        onConfirm={() => { run('resume'); }}
      />
      <ConfirmDialog
        open={pending === 'generate'}
        onOpenChange={(o) => { if (!o) setPending(null); }}
        title="Create the bills that are due?"
        description={`Every bill dated today or earlier that has not been created yet is created now${p.autoApprove ? ' as an Open bill (approved and posted to the books)' : ' as a draft'}. Each date gets one bill only.`}
        confirmLabel="Create bills"
        tone="primary"
        pending={busy('generate')}
        onConfirm={() => { run('generate'); }}
      />
      <ConfirmDialog
        open={pending === 'delete'}
        onOpenChange={(o) => { if (!o) setPending(null); }}
        title="Delete this recurring bill?"
        description="The profile and its schedule are removed. Bills it already created are kept."
        confirmLabel="Delete"
        pending={busy('delete')}
        onConfirm={() => { run('delete'); }}
      />
    </PageContainer>
  );
}
