import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { AttachmentsPanel } from '@/components/common/attachments-panel';
import { AuditTrail } from '@/components/common/audit-trail';
import { DocumentTotals, LinesTable } from '@/components/common/document-lines';
import { JournalEntries } from '@/components/common/journal-entries';
import { isStockProblem, StockProblemAlert, stockProblemFromState } from '@/components/common/stock-problem';
import { StockJournalEntries, WarehouseFact } from '@/components/common/warehouses';
import { Money } from '@/components/data-display/money';
import { DocumentStatus, StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { useGstStates, useOrganisationSettings } from '@/components/forms/entity-selects';
import { gstTreatmentLabel } from '@/components/party/types';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EditIcon, MoreIcon, PrintIcon } from '@/constants/icons';
import { formatDate, formatDateTime, todayIso } from '@/utils/dates';
import type { ActionInput, ActionResult, DocAction, DocConfig, DocFull } from './types';

/** Address snapshot stored on a document (free-form object) → lines of text. */
function addressLines(a: unknown): string[] {
  if (!a || typeof a !== 'object') return [];
  const o = a as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === 'string' && o[k] ? o[k] : null);
  return [s('attention'), s('line1'), s('line2'), [s('city'), s('postalCode')].filter(Boolean).join(' ') || null].filter((x): x is string => !!x);
}

function ActionDialog({ action, doc, onClose, onDone, onFailed }: { action: DocAction; doc: DocFull; onClose: () => void; onDone: (r: ActionResult) => void; onFailed?: (e: unknown) => boolean }) {
  const c = action.confirm;
  const [reason, setReason] = useState('');
  const [date, setDate] = useState(c?.date ? todayIso() : '');
  const [number, setNumber] = useState('');
  const run = useMutation({
    mutationFn: (input: ActionInput) => action.run(doc, input),
    onSuccess: onDone,
    onError: (e) => { if (!onFailed?.(e)) notify.error(e, `Could not ${action.label.toLowerCase()}`); },
  });
  if (!c) return null;
  const missing = (c.reason && !reason.trim()) || (c.date && !date) || (c.number && !number.trim());
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        title={c.title}
        description={c.description}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button
              variant={action.tone === 'danger' ? 'destructive' : 'primary'}
              disabled={!!missing}
              loading={run.isPending}
              onClick={() => { run.mutate({ ...(c.reason ? { reason: reason.trim() } : {}), ...(c.date ? { date } : {}), ...(c.number ? { number: number.trim() } : {}) }); }}
            >
              {c.confirmLabel}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {c.number && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="act-number" required>{c.number}</Label>
              <Input id="act-number" value={number} onChange={(e) => { setNumber(e.target.value); }} required maxLength={50} />
            </div>
          )}
          {c.date && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="act-date" required>{c.date}</Label>
              <Input id="act-date" type="date" value={date} onChange={(e) => { setDate(e.target.value); }} required />
            </div>
          )}
          {c.reason && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="act-reason" required>Reason</Label>
              <Textarea id="act-reason" value={reason} onChange={(e) => { setReason(e.target.value); }} rows={3} maxLength={500} required />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** One document: printable view, workflow actions, related records, ledger postings, files and history. */
export function DocDetailPage({ config }: { config: DocConfig }) {
  const { id = '' } = useParams();
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [tab, setTab] = useState('document');
  const [pending, setPending] = useState<DocAction | null>(null);
  const location = useLocation();
  // Stock refusals (not enough stock, a locked period would be re-costed) stay on the page until dismissed.
  const [stockProblem, setStockProblem] = useState<unknown>(() => stockProblemFromState(location.state));
  const stockFailed = (e: unknown) => {
    if (!isStockProblem(e)) return false;
    setPending(null);
    setStockProblem(e);
    return true;
  };
  const q = useQuery({ queryKey: [config.kind, id], queryFn: ({ signal }) => config.api.get(id, signal) });
  const org = useOrganisationSettings();
  const states = useGstStates();

  const direct = useMutation({
    mutationFn: ({ action, doc }: { action: DocAction; doc: DocFull }) => action.run(doc, {}),
    onSuccess: (r) => { after(r); },
    onError: (e, v) => { if (!stockFailed(e)) notify.error(e, `Could not ${v.action.label.toLowerCase()}`); },
  });

  const after = (r: ActionResult) => {
    setPending(null);
    setStockProblem(null);
    void qc.invalidateQueries({ queryKey: ['stock'] });
    void qc.invalidateQueries({ queryKey: ['items'] });
    void qc.invalidateQueries({ queryKey: [config.kind] });
    void qc.invalidateQueries({ queryKey: ['party-transactions'] });
    void qc.invalidateQueries({ queryKey: ['journals', 'source'] });
    if (r?.message) notify.success(r.message);
    if (r?.navigateTo) void navigate(r.navigateTo);
  };

  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  const d = q.data;
  const available = config.actions.filter((a) => a.when(d) && can(config.resource, a.permission));
  const primary = available.filter((a) => a.primary);
  const others = available.filter((a) => !a.primary);
  const trigger = (a: DocAction) => { if (a.confirm) setPending(a); else direct.mutate({ action: a, doc: d }); };
  const stateName = (code: string | null) => (code ? `${code} · ${states.data?.find((s) => s.code === code)?.name ?? ''}` : '—');
  const partyPath = `${config.side === 'sale' ? '/customers' : '/vendors'}/${d.partyId}`;
  const posted = !['draft'].includes(d.status) && !!config.journalSource;
  const billTo = addressLines(d.addresses?.billing);
  const shipTo = addressLines(d.addresses?.shipping);
  const o = org.data;
  const docTypeLabel = config.fields.docType && d.docType ? (config.fields.docType.options.find((x) => x.value === d.docType)?.label ?? d.docType) : null;
  const attachmentEntity = config.attachmentEntity;

  return (
    <PageContainer>
      <PageHeader
        title={d.number}
        documentTitle={`${d.number} · ${config.plural}`}
        breadcrumbs={[{ label: config.plural, to: config.basePath }, { label: d.number }]}
        status={<DocumentStatus status={d.displayStatus ?? d.status} overdue={d.overdue} />}
        description={<Link to={partyPath} className="hover:underline">{d.partyName}</Link>}
        actions={
          <>
            {config.editable(d) && can(config.resource, 'edit') && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`${config.basePath}/${d.id}/edit`}>Edit</Link>
              </Button>
            )}
            {primary.map((a) => (
              <Button key={a.key} variant={a.tone === 'danger' ? 'destructive' : a.outline ? 'outline' : 'primary'} loading={direct.isPending && direct.variables.action.key === a.key} onClick={() => { trigger(a); }}>
                {a.label}
              </Button>
            ))}
            <Button variant="outline" size="icon" aria-label="Print" onClick={() => { window.print(); }}>
              <PrintIcon aria-hidden="true" />
            </Button>
            {others.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="More actions">
                    <MoreIcon aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {others.map((a, i) => (
                    <span key={a.key}>
                      {a.tone === 'danger' && i > 0 && others[i - 1]?.tone !== 'danger' && <DropdownMenuSeparator />}
                      <DropdownMenuItem destructive={a.tone === 'danger'} onSelect={() => { trigger(a); }}>{a.label}</DropdownMenuItem>
                    </span>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      />

      {config.notice && <div className="mb-6 print-hidden empty:hidden">{config.notice(d)}</div>}
      {stockProblem !== null && <StockProblemAlert error={stockProblem} onDismiss={() => { setStockProblem(null); }} className="mb-6 print-hidden" />}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label={`${config.singular} sections`} className="print-hidden">
          <TabsTrigger value="document">{config.singular}</TabsTrigger>
          {config.Panel && <TabsTrigger value="related">{config.panelLabel ?? 'Payments and links'}</TabsTrigger>}
          {posted && <TabsTrigger value="journal">Journal</TabsTrigger>}
          {attachmentEntity && <TabsTrigger value="files">Attachments</TabsTrigger>}
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>

        <TabsContent value="document">
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
            <article className="rounded-lg border border-border bg-surface p-6 sm:p-8" aria-label={`${config.printTitle} ${d.number}`}>
              <header className="flex flex-wrap justify-between gap-6 border-b border-border pb-6">
                <div className="text-sm text-foreground-secondary">
                  <p className="text-base font-semibold text-foreground">{o?.tradeName ?? o?.legalName ?? ''}</p>
                  {o?.addressLine1 && <p>{o.addressLine1}</p>}
                  {(o?.city ?? o?.postalCode) && <p>{[o.city, o.postalCode].filter(Boolean).join(' ')}</p>}
                  {o?.gstin && <p>GSTIN <span className="font-mono">{o.gstin}</span></p>}
                </div>
                <div className="text-right">
                  <p className="text-xl font-semibold tracking-wide text-foreground">{config.printTitle}</p>
                  <p className="mt-1 text-sm text-foreground-secondary"># {d.number}</p>
                  {d.settlement.find((s) => s.strong) && (
                    <p className="mt-3 text-sm text-muted-foreground">
                      {d.settlement.find((s) => s.strong)?.label}
                      <Money value={d.settlement.find((s) => s.strong)?.value} className="block text-lg font-semibold text-foreground" />
                    </p>
                  )}
                </div>
              </header>
              <div className="grid gap-6 border-b border-border py-6 text-sm sm:grid-cols-3">
                <div>
                  <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">{config.partyHeading ?? (config.side === 'sale' ? 'Bill to' : 'Vendor')}</h3>
                  <p className="font-medium text-foreground"><Link to={partyPath} className="hover:underline">{d.partyName}</Link></p>
                  {billTo.map((l) => <p key={l} className="text-foreground-secondary">{l}</p>)}
                  {d.partyGstin && <p className="text-foreground-secondary">GSTIN <span className="font-mono">{d.partyGstin}</span></p>}
                </div>
                {shipTo.length > 0 ? (
                  <div>
                    <h3 className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Ship to</h3>
                    {shipTo.map((l) => <p key={l} className="text-foreground-secondary">{l}</p>)}
                  </div>
                ) : <div />}
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                  <dt className="text-muted-foreground">{config.fields.dateLabel}</dt>
                  <dd className="text-right text-foreground">{formatDate(d.date)}</dd>
                  {config.fields.docType && docTypeLabel && (
                    <>
                      <dt className="text-muted-foreground">{config.fields.docType.label}</dt>
                      <dd className="text-right text-foreground">{docTypeLabel}</dd>
                    </>
                  )}
                  {config.fields.secondDate && (
                    <>
                      <dt className="text-muted-foreground">{config.fields.secondDate.label}</dt>
                      <dd className="text-right text-foreground">{d.secondDate ? formatDate(d.secondDate) : '—'}</dd>
                    </>
                  )}
                  {config.fields.reference && d.reference && (
                    <>
                      <dt className="text-muted-foreground">{config.fields.reference.label}</dt>
                      <dd className="text-right text-foreground">{d.reference}</dd>
                    </>
                  )}
                  <dt className="text-muted-foreground">{config.side === 'sale' ? 'Place of supply' : 'Source of supply'}</dt>
                  <dd className="text-right text-foreground">{stateName(d.state)}</dd>
                </dl>
              </div>
              <div className="-mx-6 sm:-mx-8">
                <LinesTable lines={d.lines} />
              </div>
              <div className="border-t border-border pt-6">
                <DocumentTotals totals={d.totals} extra={d.settlement} />
                <p className="mt-2 text-right text-xs text-muted-foreground">
                  {d.supplyType === 'intra_state' ? 'Intra-state supply' : d.supplyType === 'inter_state' ? 'Inter-state supply' : ''}
                  {d.taxInclusive ? ' · rates include GST' : ''}
                  {d.reverseCharge ? ' · tax payable on reverse charge' : ''}
                </p>
              </div>
              {(d.notes ?? d.terms ?? d.reason) && (
                <div className="mt-6 grid gap-6 border-t border-border pt-6 text-sm sm:grid-cols-2">
                  {d.reason && <div><h3 className="mb-1 font-medium text-foreground">Reason</h3><p className="whitespace-pre-line text-foreground-secondary">{d.reason}</p></div>}
                  {d.notes && <div><h3 className="mb-1 font-medium text-foreground">Notes</h3><p className="whitespace-pre-line text-foreground-secondary">{d.notes}</p></div>}
                  {d.terms && <div><h3 className="mb-1 font-medium text-foreground">Terms and conditions</h3><p className="whitespace-pre-line text-foreground-secondary">{d.terms}</p></div>}
                </div>
              )}
            </article>
            <aside className="space-y-6 print-hidden">
              <Card>
                <CardHeader title="Summary" />
                <CardBody>
                  <dl className="space-y-2 text-sm">
                    <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Status</dt><dd><DocumentStatus status={d.displayStatus ?? d.status} overdue={d.overdue} /></dd></div>
                    {d.gstTreatment && <div className="flex justify-between gap-3"><dt className="text-muted-foreground">GST treatment</dt><dd className="text-right text-foreground">{gstTreatmentLabel(d.gstTreatment)}</dd></div>}
                    {d.warehouseId && <WarehouseFact warehouseId={d.warehouseId} />}
                    {d.facts.filter((f) => f.value).map((f) => (
                      <div key={f.label} className="flex justify-between gap-3">
                        <dt className="text-muted-foreground">{f.label}</dt>
                        <dd className="text-right text-foreground">{/^\d{4}-\d{2}-\d{2}T/.test(f.value ?? '') ? formatDateTime(f.value) : f.value}</dd>
                      </div>
                    ))}
                  </dl>
                </CardBody>
              </Card>
              {d.linked.length > 0 && (
                <Card>
                  <CardHeader title="Linked documents" />
                  <CardBody>
                    <ul className="space-y-2 text-sm">
                      {d.linked.map((l) => (
                        <li key={`${l.kind}-${l.id}`} className="flex items-center justify-between gap-2">
                          <span>
                            <span className="text-muted-foreground">{l.kind} </span>
                            {can(l.resource ?? config.resource, 'view') ? <Link to={l.path} className="font-medium text-accent hover:underline">{l.number}</Link> : <span className="font-medium">{l.number}</span>}
                          </span>
                          {l.status && <StatusBadge status={l.status} />}
                        </li>
                      ))}
                    </ul>
                  </CardBody>
                </Card>
              )}
            </aside>
          </div>
        </TabsContent>
        {config.Panel && <TabsContent value="related">{tab === 'related' && <config.Panel doc={d} />}</TabsContent>}
        {posted && config.journalSource && (
          <TabsContent value="journal">
            {tab === 'journal' && (
              <>
                <JournalEntries sourceType={config.journalSource} sourceId={d.id} />
                {config.fields.warehouse && <StockJournalEntries sourceType={`stock_${config.journalSource}`} sourceId={d.id} />}
              </>
            )}
          </TabsContent>
        )}
        {attachmentEntity && <TabsContent value="files">{tab === 'files' && <AttachmentsPanel entityType={attachmentEntity} entityId={d.id} resource={config.resource} />}</TabsContent>}
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType={config.auditEntity} entityId={d.id} />}</TabsContent>
      </Tabs>

      {pending && <ActionDialog action={pending} doc={d} onClose={() => { setPending(null); }} onDone={after} onFailed={stockFailed} />}
    </PageContainer>
  );
}
