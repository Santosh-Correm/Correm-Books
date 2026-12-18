import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { AttachmentsPanel } from '@/components/common/attachments-panel';
import { AuditTrail } from '@/components/common/audit-trail';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { StatTile } from '@/components/data-display/stat-tile';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { useGstStates, usePaymentTerms } from '@/components/forms/entity-selects';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { AddIcon, ChevronDown, DeleteIcon, EditIcon, MoreIcon } from '@/constants/icons';
import { formatDate } from '@/utils/dates';
import { dec } from '@/utils/money';
import { PartyStatementView } from './PartyStatementView';
import { PartyTransactions } from './PartyTransactions';
import { gstTreatmentLabel, type Party, type PartyAddress, type PartyConfig } from './types';

const dash = <span className="text-muted-foreground">—</span>;

function AddressBlock({ a, stateName }: { a: PartyAddress | undefined; stateName: (code: string | null) => string }) {
  if (!a) return <p className="text-sm text-muted-foreground">Not added</p>;
  return (
    <address className="text-sm leading-6 text-foreground not-italic">
      {a.attention && <>{a.attention}<br /></>}
      {a.line1}<br />
      {a.line2 && <>{a.line2}<br /></>}
      {[a.city, stateName(a.stateCode), a.postalCode].filter(Boolean).join(', ')}
      {a.country !== 'IN' && <><br />{a.country}</>}
      {a.phone && <><br />Phone: {a.phone}</>}
    </address>
  );
}

const NEW_TRANSACTIONS = {
  customer: [
    { label: 'Invoice', path: '/sales/invoices/new', resource: 'sales' },
    { label: 'Estimate', path: '/sales/estimates/new', resource: 'sales' },
    { label: 'Sales order', path: '/sales/orders/new', resource: 'sales' },
    { label: 'Payment received', path: '/sales/payments/new', resource: 'sales' },
    { label: 'Credit note', path: '/sales/credit-notes/new', resource: 'sales' },
  ],
  vendor: [
    { label: 'Bill', path: '/purchases/bills/new', resource: 'purchases' },
    { label: 'Purchase order', path: '/purchases/orders/new', resource: 'purchases' },
    { label: 'Payment made', path: '/purchases/payments/new', resource: 'purchases' },
    { label: 'Vendor credit', path: '/purchases/vendor-credits/new', resource: 'purchases' },
    { label: 'Expense', path: '/expenses/new', resource: 'expenses' },
  ],
} as const;

/** One customer or vendor: overview, transactions, statement, files and history (Zoho's contact page). */
export function PartyDetailPage({ config }: { config: PartyConfig }) {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState('overview');
  const [confirm, setConfirm] = useState<'delete' | 'status' | null>(null);
  const q = useQuery({ queryKey: [config.resource, id], queryFn: ({ signal }) => config.api.get(id, signal) });
  const states = useGstStates();
  const terms = usePaymentTerms();
  const stateName = (code: string | null) => (code ? (states.data?.find((s) => s.code === code)?.name ?? code) : '');

  const status = useMutation({
    mutationFn: (p: Party) => config.api.setStatus(p.id, p.version, p.status === 'active' ? 'inactive' : 'active'),
    onSuccess: (p) => {
      qc.setQueryData([config.resource, p.id], p);
      void qc.invalidateQueries({ queryKey: [config.resource, 'list'] });
      notify.success(p.status === 'active' ? `${config.singular} marked active` : `${config.singular} marked inactive`);
      setConfirm(null);
    },
    onError: (e) => { notify.error(e, 'Could not change the status'); setConfirm(null); },
  });
  const remove = useMutation({
    mutationFn: () => config.api.remove(id),
    onSuccess: () => {
      notify.success(`${config.singular} deleted`);
      qc.removeQueries({ queryKey: [config.resource, id] });
      void qc.invalidateQueries({ queryKey: [config.resource, 'list'] });
      void navigate(config.basePath);
    },
    onError: (e) => { notify.error(e, `Could not delete this ${config.singular.toLowerCase()}`); setConfirm(null); },
  });

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const p = q.data;
  const billing = p.addresses.find((a) => a.kind === 'billing' && a.isDefault) ?? p.addresses.find((a) => a.kind === 'billing');
  const shipping = p.addresses.find((a) => a.kind === 'shipping' && a.isDefault) ?? p.addresses.find((a) => a.kind === 'shipping');
  const termName = p.paymentTermDays === null ? 'Organisation default' : (terms.data?.find((t) => t.days === p.paymentTermDays)?.name ?? `Net ${String(p.paymentTermDays)} days`);
  const newItems = NEW_TRANSACTIONS[config.kind].filter((t) => can(t.resource, 'create'));
  const param = config.kind === 'customer' ? 'customerId' : 'vendorId';

  const field = (v: string | null | undefined): ReactNode => (v ? v : dash);
  return (
    <PageContainer>
      <PageHeader
        title={p.displayName}
        documentTitle={`${p.displayName} · ${config.plural}`}
        breadcrumbs={[{ label: config.plural, to: config.basePath }, { label: p.displayName }]}
        status={<StatusBadge status={p.status} />}
        description={p.companyName && p.companyName !== p.displayName ? p.companyName : undefined}
        actions={
          <>
            {can(config.resource, 'edit') && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`${config.basePath}/${p.id}/edit`}>Edit</Link>
              </Button>
            )}
            {newItems.length > 0 && p.status === 'active' && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button icon={<AddIcon />}>
                    New transaction <ChevronDown className="size-4" aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {newItems.map((t) => (
                    <DropdownMenuItem key={t.path} asChild>
                      <Link to={`${t.path}?${param}=${p.id}`}>{t.label}</Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {(can(config.resource, 'edit') || can(config.resource, 'delete')) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  <DropdownMenuLabel>{p.displayName}</DropdownMenuLabel>
                  {can(config.resource, 'edit') && <DropdownMenuItem onSelect={() => { setConfirm('status'); }}>{p.status === 'active' ? 'Mark as inactive' : 'Mark as active'}</DropdownMenuItem>}
                  {can(config.resource, 'delete') && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem destructive onSelect={() => { setConfirm('delete'); }}>
                        <DeleteIcon aria-hidden="true" /> Delete
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label={`${config.singular} sections`} className="print-hidden">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="transactions">Transactions</TabsTrigger>
          <TabsTrigger value="statement">Statement</TabsTrigger>
          <TabsTrigger value="files">Attachments</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <div className="grid gap-6 xl:grid-cols-3">
            <div className="space-y-6 xl:col-span-2">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <StatTile label={config.kind === 'customer' ? 'Outstanding receivables' : 'Outstanding payables'} value={<Money value={p.balance} />} empty={dec(p.balance).isZero()} />
                {config.kind === 'customer' && <StatTile label="Credit limit" value={p.creditLimit ? <Money value={p.creditLimit} /> : 'No limit'} empty={!p.creditLimit} />}
                <StatTile label="Opening balance" value={<Money value={p.openingBalance} />} empty={dec(p.openingBalance).isZero()} hint={p.openingBalanceDate ? `as of ${formatDate(p.openingBalanceDate)}` : undefined} />
              </div>
              {config.kind === 'customer' && p.creditLimit && dec(p.balance).gt(p.creditLimit) && (
                <p role="status" className="rounded-md border border-warning/40 bg-warning-soft px-4 py-3 text-sm text-foreground">
                  The outstanding balance is above the credit limit of <Money value={p.creditLimit} />.
                </p>
              )}
              <Card>
                <CardHeader title="Details" />
                <CardBody>
                  <DescriptionList
                    items={[
                      ...(config.kind === 'customer' ? [{ label: 'Customer type', value: p.customerType === 'individual' ? 'Individual' : 'Business' }] : []),
                      { label: 'Primary contact', value: field([p.salutation, p.firstName, p.lastName].filter(Boolean).join(' ')) },
                      { label: 'Email', value: p.email ? <a href={`mailto:${p.email}`} className="text-accent hover:underline">{p.email}</a> : dash },
                      { label: 'Work phone', value: field(p.phone) },
                      { label: 'Mobile', value: field(p.mobile) },
                      { label: 'Website', value: p.website ? <a href={p.website} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">{p.website}</a> : dash },
                      { label: 'GST treatment', value: gstTreatmentLabel(p.gstTreatment) },
                      { label: 'GSTIN', value: p.gstin ? <span className="font-mono">{p.gstin}</span> : dash },
                      { label: config.stateLabel, value: p.state ? `${p.state} · ${stateName(p.state)}` : dash },
                      { label: 'PAN', value: p.pan ? <span className="font-mono">{p.pan}</span> : dash },
                      { label: 'Payment terms', value: termName },
                      { label: 'Currency', value: p.currency },
                    ]}
                  />
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Addresses" />
                <CardBody className="grid gap-6 sm:grid-cols-2">
                  <div>
                    <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Billing address</h3>
                    <AddressBlock a={billing} stateName={stateName} />
                  </div>
                  <div>
                    <h3 className="mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Shipping address</h3>
                    <AddressBlock a={shipping} stateName={stateName} />
                  </div>
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Contact persons" description={`${String(p.contactPersons.length)} added`} />
                <CardBody>
                  {p.contactPersons.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No contact persons.</p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {p.contactPersons.map((c) => (
                        <li key={c.id ?? c.firstName} className="flex flex-wrap items-baseline justify-between gap-2 py-2.5 text-sm">
                          <span className="font-medium text-foreground">
                            {[c.salutation, c.firstName, c.lastName].filter(Boolean).join(' ')}
                            {c.isPrimary && <span className="ml-2 text-xs font-normal text-muted-foreground">Primary</span>}
                            {c.designation && <span className="block text-xs font-normal text-muted-foreground">{[c.designation, c.department].filter(Boolean).join(', ')}</span>}
                          </span>
                          <span className="text-muted-foreground">{[c.email, c.phone ?? c.mobile].filter(Boolean).join(' · ')}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardBody>
              </Card>
              {config.kind === 'vendor' && (
                <Card>
                  <CardHeader title="Bank accounts" description="Numbers are stored encrypted and shown masked." />
                  <CardBody>
                    {(p.bankAccounts ?? []).length === 0 ? (
                      <p className="text-sm text-muted-foreground">No bank accounts.</p>
                    ) : (
                      <ul className="divide-y divide-border">
                        {p.bankAccounts?.map((b) => (
                          <li key={b.id} className="flex flex-wrap justify-between gap-2 py-2.5 text-sm">
                            <span className="font-medium text-foreground">{b.bankName}{b.isPrimary && <span className="ml-2 text-xs font-normal text-muted-foreground">Primary</span>}<span className="block text-xs font-normal text-muted-foreground">{b.accountHolderName}</span></span>
                            <span className="font-mono text-muted-foreground">{b.accountNumberMasked} · {b.ifsc}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </CardBody>
                </Card>
              )}
            </div>
            <div className="space-y-6">
              {p.notes && (
                <Card>
                  <CardHeader title="Remarks" />
                  <CardBody><p className="text-sm whitespace-pre-line text-foreground">{p.notes}</p></CardBody>
                </Card>
              )}
              <Card>
                <CardHeader title="Record" />
                <CardBody>
                  <DescriptionList columns={1} items={[{ label: 'Created', value: formatDate(p.createdAt) }, { label: 'Last changed', value: formatDate(p.updatedAt) }]} />
                </CardBody>
              </Card>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="transactions">{tab === 'transactions' && <PartyTransactions kind={config.kind} id={p.id} />}</TabsContent>
        <TabsContent value="statement">{tab === 'statement' && <PartyStatementView config={config} party={p} />}</TabsContent>
        <TabsContent value="files">{tab === 'files' && <AttachmentsPanel entityType={config.attachmentEntity} entityId={p.id} resource={config.resource} />}</TabsContent>
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType={config.kind} entityId={p.id} />}</TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirm === 'status'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={p.status === 'active' ? `Mark ${p.displayName} as inactive?` : `Mark ${p.displayName} as active?`}
        description={p.status === 'active' ? `Inactive ${config.plural.toLowerCase()} cannot be chosen on new transactions. Existing transactions are not affected.` : `${p.displayName} can be chosen on new transactions again.`}
        confirmLabel={p.status === 'active' ? 'Mark inactive' : 'Mark active'}
        tone="primary"
        pending={status.isPending}
        onConfirm={() => { status.mutate(p); }}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={`Delete ${p.displayName}?`}
        description={`This cannot be undone. A ${config.singular.toLowerCase()} with transactions cannot be deleted; mark it inactive instead.`}
        confirmLabel="Delete"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
    </PageContainer>
  );
}
