import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createColumnHelper } from '@tanstack/react-table';
import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, unwrap, type PageMeta } from '@/api/client';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { AttachmentsPanel } from '@/components/common/attachments-panel';
import type { AttachmentEntity } from '@/components/common/attachments-panel';
import { AuditTrail } from '@/components/common/audit-trail';
import { JournalEntries } from '@/components/common/journal-entries';
import { DataTable, DateRangeFilter, TableFilter } from '@/components/data-display/data-table';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormActions, FormField, FormSection } from '@/components/forms/form-field';
import { AccountSelect, CustomerSelect, VendorSelect } from '@/components/forms/entity-selects';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AddIcon, PaymentIcon } from '@/constants/icons';
import { AFTER_SAVE, UnsavedChangesGuard } from '@/hooks/use-unsaved-changes';
import { useListParams } from '@/hooks/use-list-params';
import { formatDate, formatDateTime, todayIso } from '@/utils/dates';
import { newIdempotencyKey } from '@/utils/ids';
import { dec, sumAmounts, toAmount } from '@/utils/money';
import type { Resource } from '@/utils/permissions';
import { AllocationTable, PAYMENT_MODES, paymentModeLabel, type OpenDoc, type PaymentMode } from './CreditPanel';

/** Accounts a payment can go through: the backend accepts these subtypes (and rejects tax / system-only accounts). */
export const PAYMENT_ACCOUNT_SUBTYPES = ['bank', 'cash', 'credit_card', 'other_current_asset'];

export interface PaymentSummary {
  id: string;
  number: string;
  partyId: string;
  partyName: string;
  date: string;
  amount: string;
  unused: string;
  mode: string;
  reference: string | null;
  status: string;
}

export interface PaymentFull extends PaymentSummary {
  applied: string;
  accountId: string;
  notes: string | null;
  voidedAt: string | null;
  voidReason: string | null;
  allocations: { docId: string; docNumber: string; amount: string }[];
  version: number;
}

export interface PaymentBody {
  partyId: string;
  date: string;
  amount: string;
  mode: PaymentMode;
  accountId: string | null;
  reference: string | null;
  notes: string | null;
  allocations: { docId: string; amount: string }[];
}

export interface PaymentListQuery {
  page: number;
  pageSize: number;
  partyId?: string;
  status?: string;
  from?: string;
  to?: string;
}

export interface PaymentConfig {
  kind: 'customer_payment' | 'vendor_payment';
  side: 'sale' | 'purchase';
  resource: Resource;
  singular: string;
  plural: string;
  basePath: string;
  partyLabel: 'Customer' | 'Vendor';
  partyParam: 'customerId' | 'vendorId';
  docLabel: 'Invoice' | 'Bill';
  docParam: 'invoiceId' | 'billId';
  docPath: (id: string) => string;
  accountLabel: string;
  /** Vendor payments must name the account; customer payments default to Undeposited funds. */
  accountRequired: boolean;
  accountHint: string;
  attachmentEntity: AttachmentEntity;
  description: string;
  emptyText: string;
  api: {
    list: (q: PaymentListQuery, signal: AbortSignal) => Promise<{ items: PaymentSummary[]; meta: PageMeta }>;
    get: (id: string, signal?: AbortSignal) => Promise<PaymentFull>;
    create: (body: PaymentBody, idempotencyKey: string) => Promise<PaymentFull>;
    allocate: (id: string, rows: { docId: string; amount: string }[]) => Promise<PaymentFull>;
    void: (id: string, reason: string) => Promise<PaymentFull>;
    openDocs: (partyId: string, signal: AbortSignal) => Promise<OpenDoc[]>;
  };
}

const amountRe = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;
const STATUSES = [
  { value: 'recorded', label: 'Recorded' },
  { value: 'void', label: 'Void' },
];

function usePartyName(side: 'sale' | 'purchase', id: string | null | undefined) {
  return useQuery({
    queryKey: ['party-name', side, id],
    queryFn: async ({ signal }) =>
      side === 'sale'
        ? (await unwrap(api.GET('/api/v1/customers/{id}', { params: { path: { id: id ?? '' } }, signal }))).displayName
        : (await unwrap(api.GET('/api/v1/vendors/{id}', { params: { path: { id: id ?? '' } }, signal }))).displayName,
    enabled: !!id,
    staleTime: 5 * 60_000,
  });
}

const col = createColumnHelper<PaymentSummary>();

export function PaymentListPage({ config }: { config: PaymentConfig }) {
  const { can } = useSession();
  const lp = useListParams(['status', config.partyParam, 'from', 'to']);
  const query: PaymentListQuery = {
    page: lp.page,
    pageSize: lp.pageSize,
    ...(lp.filters.status ? { status: lp.filters.status } : {}),
    ...(lp.filters[config.partyParam] ? { partyId: lp.filters[config.partyParam] } : {}),
    ...(lp.filters.from ? { from: lp.filters.from } : {}),
    ...(lp.filters.to ? { to: lp.filters.to } : {}),
  };
  const list = useQuery({ queryKey: [config.kind, 'list', query], queryFn: ({ signal }) => config.api.list(query, signal), placeholderData: keepPreviousData });
  const partyId = lp.filters[config.partyParam];
  const partyName = usePartyName(config.side, partyId);
  const PartySelect = config.side === 'sale' ? CustomerSelect : VendorSelect;
  const columns = useMemo(
    () => [
      col.accessor('date', { header: 'Date', meta: { hideable: false }, cell: (c) => formatDate(c.getValue()) }),
      col.accessor('number', { header: 'Payment #', meta: { hideable: false }, cell: (c) => <Link to={`${config.basePath}/${c.row.original.id}`} className="font-medium text-accent hover:underline">{c.getValue()}</Link> }),
      col.accessor('partyName', { header: config.partyLabel, cell: (c) => <Link to={`${config.side === 'sale' ? '/customers' : '/vendors'}/${c.row.original.partyId}`} className="hover:underline">{c.getValue()}</Link> }),
      col.accessor('mode', { header: 'Mode', cell: (c) => paymentModeLabel(c.getValue()) }),
      col.accessor('reference', { header: 'Reference', cell: (c) => c.getValue() ?? <span className="text-muted-foreground">—</span> }),
      col.accessor('status', { header: 'Status', cell: (c) => <StatusBadge status={c.getValue()} /> }),
      col.accessor('amount', { header: 'Amount', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
      col.accessor('unused', { header: 'Unused', meta: { numeric: true }, cell: (c) => <Money value={c.getValue()} /> }),
    ],
    [config],
  );
  const filtered = lp.activeFilterCount > 0;
  const newLink = `${config.basePath}/new${partyId ? `?${config.partyParam}=${partyId}` : ''}`;
  return (
    <PageContainer>
      <PageHeader
        title={config.plural}
        description={config.description}
        actions={can(config.resource, 'create') && <Button asChild icon={<AddIcon />}><Link to={newLink}>Record payment</Link></Button>}
      />
      <DataTable
        id={config.kind}
        caption={`${config.plural} list`}
        columns={columns}
        data={list.data?.items}
        meta={list.data?.meta}
        isLoading={list.isPending}
        error={list.error}
        onRetry={() => void list.refetch()}
        onPageChange={(page) => { lp.update({ page }, false); }}
        onPageSizeChange={(pageSize) => { lp.update({ pageSize }); }}
        rowKey={(r) => r.id}
        toolbar={
          <>
            <TableFilter label="Status" value={lp.filters.status} onChange={(v) => { lp.update({ status: v }); }} options={STATUSES} />
            <div className="w-56">
              <PartySelect
                aria-label={`Filter by ${config.partyLabel.toLowerCase()}`}
                value={partyId ?? null}
                selectedLabel={partyName.data}
                placeholder={`All ${config.partyLabel.toLowerCase()}s`}
                clearable
                className="[&_button]:h-8"
                onChange={(v) => { lp.update({ [config.partyParam]: v ?? undefined }); }}
              />
            </div>
            <DateRangeFilter from={lp.filters.from} to={lp.filters.to} onChange={(r) => { lp.update({ from: r.from, to: r.to }); }} />
            {filtered && <Button variant="ghost" size="sm" onClick={lp.reset}>Clear filters</Button>}
          </>
        }
        empty={
          filtered ? (
            <EmptyState title="No payments match" description="Try other filters." action={<Button variant="secondary" onClick={lp.reset}>Clear filters</Button>} />
          ) : (
            <EmptyState icon={<PaymentIcon />} title={`No ${config.plural.toLowerCase()} yet`} description={config.emptyText} action={can(config.resource, 'create') && <Button asChild icon={<AddIcon />}><Link to={config.basePath + '/new'}>Record payment</Link></Button>} />
          )
        }
      />
    </PageContainer>
  );
}

/** Record a payment (Zoho's "Record payment"): party, amount, how it was paid, and which open documents it settles. */
export function PaymentFormPage({ config }: { config: PaymentConfig }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const presetParty = params.get(config.partyParam);
  const presetDoc = params.get(config.docParam);
  const key = useRef(newIdempotencyKey());
  const [partyId, setPartyId] = useState<string | null>(presetParty);
  const [date, setDate] = useState(todayIso());
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<PaymentMode>('bank_transfer');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [accountLabel, setAccountLabel] = useState<string | undefined>(undefined);
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [presetApplied, setPresetApplied] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const partyName = usePartyName(config.side, presetParty);
  const open = useQuery({ queryKey: ['open-docs', config.kind, partyId], queryFn: ({ signal }) => config.api.openDocs(partyId ?? '', signal), enabled: !!partyId });

  // Coming from an invoice / bill: fill its balance once its open documents have loaded.
  if (presetDoc && open.data && presetApplied !== presetDoc) {
    const d = open.data.find((o) => o.id === presetDoc);
    setPresetApplied(presetDoc);
    if (d) {
      setValues({ [d.id]: toAmount(d.balance) });
      if (!amount) setAmount(toAmount(d.balance));
    }
  }

  const rows = Object.entries(values).filter(([, v]) => amountRe.test(v) && dec(v).gt(0)).map(([docId, a]) => ({ docId, amount: a }));
  const allocated = sumAmounts(rows.map((r) => r.amount));
  const amountOk = amountRe.test(amount) && dec(amount).gt(0);
  const badRow = Object.entries(values).some(([id, v]) => v !== '' && (!amountRe.test(v) || dec(v).gt(open.data?.find((o) => o.id === id)?.balance ?? '0')));
  const over = amountOk && dec(allocated).gt(amount);
  const errors = {
    party: !partyId ? `Choose the ${config.partyLabel.toLowerCase()}.` : undefined,
    amount: !amountOk ? 'Enter an amount greater than 0 with at most 2 decimals.' : undefined,
    date: !date ? 'Enter the payment date.' : undefined,
    account: config.accountRequired && !accountId ? `Choose the account the payment ${config.side === 'sale' ? 'went into' : 'was paid from'}.` : undefined,
  };
  const invalid = Object.values(errors).some(Boolean) || badRow || over;
  const dirty = !!partyId && partyId !== presetParty ? true : amount !== '' || reference !== '' || notes !== '' || rows.length > 0;

  const save = useMutation({
    mutationFn: () => config.api.create({ partyId: partyId ?? '', date, amount, mode, accountId, reference: reference.trim() || null, notes: notes.trim() || null, allocations: rows }, key.current),
    onSuccess: (p) => {
      key.current = newIdempotencyKey();
      notify.success(`Payment ${p.number} recorded`);
      void qc.invalidateQueries({ queryKey: [config.kind] });
      void qc.invalidateQueries({ queryKey: [config.side === 'sale' ? 'invoice' : 'bill'] });
      void qc.invalidateQueries({ queryKey: ['open-docs'] });
      void navigate(`${config.basePath}/${p.id}`, { replace: true, state: AFTER_SAVE });
    },
    onError: (e) => {
      // The key is kept: a failed request stores nothing, and after a lost response the same key
      // replays the recorded payment instead of creating a second one.
      if (asApiError(e).code === 'IDEMPOTENCY_KEY_REUSED') {
        // An earlier attempt with this key was recorded, then the form changed. Say so; a new key
        // is issued so a deliberate second payment is possible after checking.
        key.current = newIdempotencyKey();
        notify.error(e, 'An earlier attempt of this payment was already recorded. Check the payments list before recording it again.');
        return;
      }
      notify.error(e, 'Could not record the payment');
    },
  });

  const PartySelect = config.side === 'sale' ? CustomerSelect : VendorSelect;
  const show = (k: keyof typeof errors) => (submitted ? errors[k] : undefined);
  return (
    <PageContainer width="form">
      <PageHeader title={`Record ${config.singular.toLowerCase()}`} breadcrumbs={[{ label: config.plural, to: config.basePath }, { label: 'New' }]} />
      <UnsavedChangesGuard when={dirty} />
      <form
        noValidate
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(true);
          if (!invalid) save.mutate();
        }}
      >
        <Card>
          <CardBody className="space-y-6">
            <FormSection title="Payment">
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField label={config.partyLabel} required error={show('party')} className="sm:col-span-2">
                  {(p) => (
                    <PartySelect
                      {...p}
                      value={partyId}
                      selectedLabel={partyId === presetParty ? partyName.data : undefined}
                      onChange={(v) => { setPartyId(v); setValues({}); }}
                    />
                  )}
                </FormField>
                <FormField label="Amount (₹)" required error={show('amount')} hint={open.data && open.data.length > 0 ? <>Total due: <Money value={sumAmounts(open.data.map((o) => o.balance))} /></> : undefined}>
                  {(p) => <Input {...p} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value.trim()); }} className="tabular" />}
                </FormField>
                <FormField label="Payment date" required error={show('date')}>
                  {(p) => <Input {...p} type="date" value={date} onChange={(e) => { setDate(e.target.value); }} />}
                </FormField>
                <FormField label="Payment mode" required>
                  {(p) => (
                    <NativeSelect {...p} value={mode} onChange={(e) => { setMode(e.target.value as PaymentMode); }}>
                      {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                    </NativeSelect>
                  )}
                </FormField>
                <FormField label={config.accountLabel} required={config.accountRequired} error={show('account')} hint={config.accountHint}>
                  {(p) => (
                    <AccountSelect
                      {...p}
                      subtypes={PAYMENT_ACCOUNT_SUBTYPES}
                      value={accountId}
                      selectedLabel={accountLabel}
                      clearable={!config.accountRequired}
                      placeholder={config.accountRequired ? 'Choose an account' : 'Undeposited funds (default)'}
                      onChange={(v, o) => { setAccountId(v); setAccountLabel(o?.label); }}
                    />
                  )}
                </FormField>
                <FormField label="Reference" hint="Cheque number, UTR or transaction ID.">
                  {(p) => <Input {...p} value={reference} onChange={(e) => { setReference(e.target.value); }} maxLength={100} />}
                </FormField>
              </div>
            </FormSection>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title={`Apply to ${config.docLabel.toLowerCase()}s`} description={`Anything not applied stays as the ${config.partyLabel.toLowerCase()}’s ${config.side === 'sale' ? 'advance (credit)' : 'advance paid'} and can be applied later.`} />
          <CardBody className="space-y-3">
            {!partyId && <p className="text-sm text-muted-foreground">Choose the {config.partyLabel.toLowerCase()} to see their open {config.docLabel.toLowerCase()}s.</p>}
            {partyId && open.isPending && <Skeleton className="h-24 w-full" />}
            {open.error && <ErrorState error={open.error} onRetry={() => void open.refetch()} />}
            {open.data?.length === 0 && <EmptyState title={`No open ${config.docLabel.toLowerCase()}s`} description={`The whole amount is recorded as an advance from this ${config.partyLabel.toLowerCase()}.`} className="py-6" />}
            {open.data && open.data.length > 0 && (
              <AllocationTable docs={open.data} values={values} onChange={(id, v) => { setValues((s) => ({ ...s, [id]: v })); }} docLabel={config.docLabel} docPath={config.docPath} max={amountOk ? amount : undefined} />
            )}
            {amountOk && rows.length > 0 && !over && (
              <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-1 text-sm">
                <dt className="text-muted-foreground">Amount</dt><dd className="text-right"><Money value={amount} /></dd>
                <dt className="text-muted-foreground">Applied</dt><dd className="text-right"><Money value={allocated} /></dd>
                <dt className="font-medium">Left as advance</dt><dd className="text-right font-medium"><Money value={dec(amount).minus(allocated).toString()} /></dd>
              </dl>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardBody>
            <FormField label="Notes">
              {(p) => <Textarea {...p} value={notes} onChange={(e) => { setNotes(e.target.value); }} rows={3} maxLength={2000} />}
            </FormField>
          </CardBody>
        </Card>
        {submitted && invalid && <InlineAlert tone="danger">Fix the highlighted fields before saving.</InlineAlert>}
        <FormActions>
          <Button type="submit" loading={save.isPending}>Record payment</Button>
          <Button type="button" variant="outline" onClick={() => { void navigate(-1); }}>Cancel</Button>
        </FormActions>
      </form>
    </PageContainer>
  );
}

function AllocateDialog({ config, payment, onClose }: { config: PaymentConfig; payment: PaymentFull; onClose: () => void }) {
  const qc = useQueryClient();
  const [values, setValues] = useState<Record<string, string>>({});
  const open = useQuery({ queryKey: ['open-docs', config.kind, payment.partyId], queryFn: ({ signal }) => config.api.openDocs(payment.partyId, signal) });
  const rows = Object.entries(values).filter(([, v]) => amountRe.test(v) && dec(v).gt(0)).map(([docId, a]) => ({ docId, amount: a }));
  const total = sumAmounts(rows.map((r) => r.amount));
  const invalid = Object.entries(values).some(([id, v]) => v !== '' && (!amountRe.test(v) || dec(v).gt(open.data?.find((o) => o.id === id)?.balance ?? '0')));
  const allocate = useMutation({
    mutationFn: () => config.api.allocate(payment.id, rows),
    onSuccess: () => {
      notify.success('Payment applied');
      void qc.invalidateQueries({ queryKey: [config.kind] });
      void qc.invalidateQueries({ queryKey: ['open-docs'] });
      onClose();
    },
    onError: (e) => { notify.error(e, 'Could not apply the payment'); },
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        size="xl"
        title={`Apply to ${config.docLabel.toLowerCase()}s`}
        description={<>Unused amount: <Money value={payment.unused} /></>}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button disabled={rows.length === 0 || invalid || dec(total).gt(payment.unused)} loading={allocate.isPending} onClick={() => { allocate.mutate(); }}>Apply</Button>
          </>
        }
      >
        {open.isPending && <Skeleton className="h-24 w-full" />}
        {open.error && <ErrorState error={open.error} />}
        {open.data?.length === 0 && <EmptyState title={`No open ${config.docLabel.toLowerCase()}s`} />}
        {open.data && open.data.length > 0 && <AllocationTable docs={open.data} values={values} onChange={(id, v) => { setValues((s) => ({ ...s, [id]: v })); }} docLabel={config.docLabel} docPath={config.docPath} max={payment.unused} />}
      </DialogContent>
    </Dialog>
  );
}

export function PaymentDetailPage({ config }: { config: PaymentConfig }) {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const [tab, setTab] = useState('overview');
  const [dialog, setDialog] = useState<'allocate' | 'void' | null>(null);
  const [reason, setReason] = useState('');
  const q = useQuery({ queryKey: [config.kind, id], queryFn: ({ signal }) => config.api.get(id, signal) });
  const voidMut = useMutation({
    mutationFn: () => config.api.void(id, reason.trim()),
    onSuccess: () => {
      notify.success('Payment voided');
      setDialog(null);
      setReason('');
      void qc.invalidateQueries({ queryKey: [config.kind] });
      void qc.invalidateQueries({ queryKey: [config.side === 'sale' ? 'invoice' : 'bill'] });
    },
    onError: (e) => { notify.error(e, 'Could not void the payment'); },
  });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const p = q.data;
  const live = p.status !== 'void';
  return (
    <PageContainer>
      <PageHeader
        title={p.number}
        status={<StatusBadge status={p.status} />}
        description={<>{config.side === 'sale' ? 'From' : 'To'} <Link to={`${config.side === 'sale' ? '/customers' : '/vendors'}/${p.partyId}`} className="text-accent underline underline-offset-2 hover:decoration-2">{p.partyName}</Link> · {formatDate(p.date)}</>}
        breadcrumbs={[{ label: config.plural, to: config.basePath }, { label: p.number }]}
        actions={
          <>
            {live && dec(p.unused).gt(0) && can(config.resource, 'edit') && <Button onClick={() => { setDialog('allocate'); }}>Apply to {config.docLabel.toLowerCase()}s</Button>}
            {live && can(config.resource, 'approve') && <Button variant="outline" onClick={() => { setDialog('void'); }}>Void</Button>}
          </>
        }
      />
      {!live && <InlineAlert tone="warning" title="This payment is void" className="mb-4">{p.voidReason}{p.voidedAt ? ` · ${formatDateTime(p.voidedAt)}` : ''}</InlineAlert>}
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Payment sections">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="journal">Journal</TabsTrigger>
          <TabsTrigger value="files">Attachments</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <div className="grid gap-6 lg:grid-cols-3">
            <Card className="lg:col-span-1">
              <CardHeader title="Payment" />
              <CardBody>
                <DescriptionList
                  columns={1}
                  items={[
                    { label: 'Amount', value: <Money value={p.amount} className="text-lg font-semibold" /> },
                    { label: 'Applied', value: <Money value={p.applied} /> },
                    { label: 'Unused (advance)', value: <Money value={p.unused} /> },
                    { label: 'Mode', value: paymentModeLabel(p.mode) },
                    { label: 'Reference', value: p.reference ?? '—' },
                    { label: 'Notes', value: p.notes ?? '—' },
                  ]}
                />
              </CardBody>
            </Card>
            <Card className="lg:col-span-2">
              <CardHeader title={`Applied to ${config.docLabel.toLowerCase()}s`} />
              <CardBody className="px-0 pb-0">
                {p.allocations.length === 0 ? (
                  <EmptyState title="Not applied" description={live ? `The whole amount is an advance. Apply it to ${config.docLabel.toLowerCase()}s when they are raised.` : undefined} className="py-6" />
                ) : (
                  <Table caption="Allocations">
                    <THead><TR><TH>{config.docLabel}</TH><TH numeric>Amount applied</TH></TR></THead>
                    <TBody>
                      {p.allocations.map((a) => (
                        <TR key={a.docId}>
                          <TD><Link to={config.docPath(a.docId)} className="font-medium text-accent hover:underline">{a.docNumber}</Link></TD>
                          <TD numeric><Money value={a.amount} /></TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                )}
              </CardBody>
            </Card>
          </div>
        </TabsContent>
        <TabsContent value="journal">{tab === 'journal' && <JournalEntries sourceType={config.kind} sourceId={p.id} />}</TabsContent>
        <TabsContent value="files">{tab === 'files' && <AttachmentsPanel entityType={config.attachmentEntity} entityId={p.id} resource={config.resource} />}</TabsContent>
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType={config.kind} entityId={p.id} />}</TabsContent>
      </Tabs>
      {dialog === 'allocate' && <AllocateDialog config={config} payment={p} onClose={() => { setDialog(null); }} />}
      <ConfirmDialog
        open={dialog === 'void'}
        onOpenChange={(o) => { if (!o) { setDialog(null); setReason(''); } }}
        title="Void this payment?"
        description={`Its allocations are removed (the ${config.docLabel.toLowerCase()}s become due again) and its ledger posting is reversed. This cannot be undone.`}
        confirmLabel="Void payment"
        pending={voidMut.isPending}
        confirmDisabled={!reason.trim()}
        onConfirm={() => { voidMut.mutate(); }}
      >
        <div className="mt-3 flex flex-col gap-1.5">
          <Label htmlFor="void-payment-reason" required>Reason</Label>
          <Textarea id="void-payment-reason" value={reason} onChange={(e) => { setReason(e.target.value); }} rows={2} required />
        </div>
      </ConfirmDialog>
    </PageContainer>
  );
}
