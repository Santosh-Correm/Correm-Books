import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { useSession } from '@/app/providers/session';
import { AttachmentsPanel } from '@/components/common/attachments-panel';
import { AuditTrail } from '@/components/common/audit-trail';
import { JournalEntries } from '@/components/common/journal-entries';
import { isStockProblem, StockProblemAlert } from '@/components/common/stock-problem';
import { DescriptionList } from '@/components/data-display/description-list';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApproveIcon, DeleteIcon, EditIcon, VoidIcon } from '@/constants/icons';
import { formatDate, formatDateTime } from '@/utils/dates';
import { dec, formatMoney, formatQuantity } from '@/utils/money';
import { ApiError } from '@/api/errors';
import { adjustmentApi, stockKeys, type Adjustment } from '../stock-api';

const BASE = '/inventory/adjustments';
const dash = <span className="text-muted-foreground">—</span>;

/** Error carried from the form when "Save and adjust" saved the draft but adjusting it was refused. */
function followUpOf(state: unknown): ApiError | null {
  if (!state || typeof state !== 'object' || !('followUp' in state)) return null;
  const f = (state as { followUp?: { status?: number; code?: string; message?: string; details?: unknown } }).followUp;
  return f ? new ApiError(f.status ?? 422, f.code ?? 'BUSINESS_RULE_VIOLATION', f.message ?? 'Not adjusted', f.details) : null;
}

/** One inventory adjustment: lines and values posted, adjust / void / delete, journal, files and history. */
export default function AdjustmentDetailPage() {
  const { id = '' } = useParams();
  const [deleted, setDeleted] = useState(false);
  const q = useQuery({ queryKey: stockKeys.adjustment(id), queryFn: ({ signal }) => adjustmentApi.get(id, signal), enabled: !deleted });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  return <AdjustmentView a={q.data} onDeleted={() => { setDeleted(true); }} />;
}

function AdjustmentView({ a, onDeleted }: { a: Adjustment; onDeleted: () => void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const reasonId = useId();
  const [tab, setTab] = useState('details');
  const [confirm, setConfirm] = useState<'adjust' | 'void' | 'delete' | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidError, setVoidError] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(() => followUpOf(location.state));

  const refresh = (next?: Adjustment) => {
    if (next) qc.setQueryData(stockKeys.adjustment(next.id), next);
    void qc.invalidateQueries({ queryKey: stockKeys.all });
    void qc.invalidateQueries({ queryKey: ['items'] });
    void qc.invalidateQueries({ queryKey: ['journals'] });
  };
  const failed = (e: unknown, what: string) => {
    setConfirm(null);
    if (isStockProblem(e)) setProblem(e);
    else notify.error(e, `Could not ${what}`);
  };
  const adjust = useMutation({
    mutationFn: () => adjustmentApi.adjust(a.id, a.version),
    onSuccess: (next) => { setProblem(null); setConfirm(null); refresh(next); notify.success('Stock adjusted', next.adjustmentNumber); },
    onError: (e) => { failed(e, 'adjust the stock'); },
  });
  const voiding = useMutation({
    mutationFn: () => adjustmentApi.void(a.id, a.version, voidReason.trim()),
    onSuccess: (next) => { setProblem(null); setConfirm(null); setVoidReason(''); refresh(next); notify.success('Adjustment voided', next.adjustmentNumber); },
    onError: (e) => { failed(e, 'void the adjustment'); },
  });
  const remove = useMutation({
    mutationFn: () => adjustmentApi.remove(a.id),
    onSuccess: () => {
      onDeleted();
      notify.success('Draft adjustment deleted', a.adjustmentNumber);
      void qc.invalidateQueries({ queryKey: stockKeys.adjustments });
      void navigate(BASE, { replace: true });
    },
    onError: (e) => { failed(e, 'delete the adjustment'); },
  });

  const draft = a.status === 'draft';
  const isQuantity = a.mode === 'quantity';
  const accountText = a.account.code ? `${a.account.code} · ${a.account.name}` : a.account.name;
  const canApprove = can('items', 'approve');
  return (
    <PageContainer>
      <PageHeader
        title={a.adjustmentNumber}
        documentTitle={`${a.adjustmentNumber} · Inventory adjustments`}
        breadcrumbs={[{ label: 'Inventory adjustments', to: BASE }, { label: a.adjustmentNumber }]}
        status={<StatusBadge status={a.status} label={a.status === 'adjusted' ? 'Adjusted' : undefined} />}
        description={`${isQuantity ? 'Quantity' : 'Value'} adjustment · ${a.warehouse.name} · ${formatDate(a.adjustmentDate)}`}
        actions={
          <>
            {draft && can('items', 'edit') && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`${BASE}/${a.id}/edit`}>Edit</Link>
              </Button>
            )}
            {draft && canApprove && (
              <Button icon={<ApproveIcon />} onClick={() => { setConfirm('adjust'); }}>
                Adjust stock
              </Button>
            )}
            {a.status === 'adjusted' && canApprove && (
              <Button variant="outline" icon={<VoidIcon />} onClick={() => { setVoidError(null); setConfirm('void'); }}>
                Void
              </Button>
            )}
            {draft && can('items', 'delete') && (
              <Button variant="outline" icon={<DeleteIcon />} onClick={() => { setConfirm('delete'); }}>
                Delete
              </Button>
            )}
          </>
        }
      />

      {problem !== null && <StockProblemAlert error={problem} onDismiss={() => { setProblem(null); }} className="mb-6" />}
      {draft && (
        <InlineAlert tone="info" className="mb-6" title="Draft">
          A draft changes no stock and posts nothing. {canApprove ? 'Adjust it to apply it.' : 'Someone who can approve items adjusts it.'}
        </InlineAlert>
      )}
      {a.status === 'void' && (
        <InlineAlert tone="warning" className="mb-6" title="This adjustment is void">
          Voided {formatDateTime(a.voidedAt)}. {a.voidReason ? `Reason: ${a.voidReason}.` : ''} Its stock change was removed and its posting reversed; later costs were recalculated.
        </InlineAlert>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Adjustment sections">
          <TabsTrigger value="details">Details</TabsTrigger>
          {!draft && <TabsTrigger value="journal">Journal</TabsTrigger>}
          <TabsTrigger value="files">Attachments</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="details">
          <div className="space-y-6">
            <Card>
              <CardHeader title="Details" />
              <CardBody>
                <DescriptionList
                  columns={3}
                  items={[
                    { label: 'Date', value: formatDate(a.adjustmentDate) },
                    { label: 'Mode', value: isQuantity ? 'Quantity adjustment' : 'Value adjustment' },
                    { label: 'Warehouse', value: a.warehouse.name },
                    { label: 'Account', value: accountText },
                    { label: 'Reason', value: a.reason },
                    { label: 'Reference', value: a.reference ?? dash },
                    { label: 'Adjusted', value: a.adjustedAt ? formatDateTime(a.adjustedAt) : dash },
                    { label: 'Value posted', value: a.totalValue === null ? <span className="text-muted-foreground">Not posted</span> : <Money value={a.totalValue} signed /> },
                    { label: 'Created', value: formatDateTime(a.createdAt) },
                    ...(a.description ? [{ label: 'Description', value: <span className="whitespace-pre-line">{a.description}</span>, wide: true }] : []),
                  ]}
                />
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Items" description={a.status === 'adjusted' ? 'Values are first-in first-out costs worked out by the server; a backdated purchase or sale can re-cost them later.' : undefined} />
              <Table caption={`Lines of ${a.adjustmentNumber}`}>
                <THead>
                  <TR>
                    <TH>#</TH>
                    <TH>Item</TH>
                    {isQuantity ? <TH numeric>Quantity adjusted</TH> : <TH numeric>Value adjusted</TH>}
                    {isQuantity && <TH numeric>Cost per unit</TH>}
                    <TH numeric>Value posted</TH>
                    <TH>Description</TH>
                  </TR>
                </THead>
                <TBody>
                  {a.lines.map((l) => (
                    <TR key={l.id}>
                      <TD className="text-muted-foreground">{l.lineNumber}</TD>
                      <TD>
                        <Link to={`/inventory/items/${l.item.id}`} className="font-medium text-accent hover:underline">{l.item.name}</Link>
                        {l.item.sku && <span className="block font-mono text-xs text-muted-foreground">SKU {l.item.sku}</span>}
                      </TD>
                      {isQuantity ? (
                        <TD numeric className="tabular">{dec(l.quantityAdjusted).gt(0) ? '+' : ''}{formatQuantity(l.quantityAdjusted)}{l.item.unit ? ` ${l.item.unit}` : ''}</TD>
                      ) : (
                        <TD numeric><Money value={l.valueAdjusted} signed /></TD>
                      )}
                      {isQuantity && <TD numeric>{l.unitCost !== null && dec(l.quantityAdjusted).gt(0) ? formatMoney(l.unitCost, { decimals: Math.min(6, Math.max(2, dec(l.unitCost).decimalPlaces())) }) : <span className="text-muted-foreground">{dec(l.quantityAdjusted).lt(0) ? 'FIFO cost' : 'Purchase price'}</span>}</TD>}
                      <TD numeric>{l.value === null ? dash : <Money value={l.value} signed />}</TD>
                      <TD className="text-muted-foreground">{l.description ?? ''}</TD>
                    </TR>
                  ))}
                </TBody>
                {a.totalValue !== null && (
                  <TFoot>
                    <TR>
                      <TD colSpan={isQuantity ? 4 : 3}>Total value posted</TD>
                      <TD numeric><Money value={a.totalValue} signed /></TD>
                      <TD />
                    </TR>
                  </TFoot>
                )}
              </Table>
            </Card>
          </div>
        </TabsContent>
        {!draft && <TabsContent value="journal">{tab === 'journal' && <JournalEntries sourceType="inventory_adjustment" sourceId={a.id} />}</TabsContent>}
        <TabsContent value="files">{tab === 'files' && <AttachmentsPanel entityType="inventory_adjustment" entityId={a.id} resource="items" />}</TabsContent>
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType="inventory_adjustment" entityId={a.id} />}</TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirm === 'adjust'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={`Adjust stock with ${a.adjustmentNumber}?`}
        description={
          isQuantity
            ? `The quantities change in ${a.warehouse.name} on ${formatDate(a.adjustmentDate)}. Stock added is valued at its cost per unit, stock removed at first-in first-out cost; the difference is posted between Inventory Asset and ${accountText}. Stock can never go below zero.`
            : `The value of the stock on hand changes on ${formatDate(a.adjustmentDate)}, spread over the units on hand; the change is posted between Inventory Asset and ${accountText}.`
        }
        confirmLabel="Adjust stock"
        tone="primary"
        pending={adjust.isPending}
        onConfirm={() => { adjust.mutate(); }}
      />
      <ConfirmDialog
        open={confirm === 'void'}
        onOpenChange={(o) => { if (!o) { setConfirm(null); setVoidError(null); } }}
        title={`Void ${a.adjustmentNumber}?`}
        description="Its stock change is removed and its posting reversed on its date. Refused if the stock it added was already used, or if it would re-cost a document in a locked period."
        confirmLabel="Void adjustment"
        pending={voiding.isPending}
        onConfirm={() => {
          if (voidReason.trim().length < 3) { setVoidError('Give a reason of at least 3 characters.'); return; }
          setVoidError(null);
          voiding.mutate();
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={reasonId} required>Reason</Label>
          <Textarea id={reasonId} value={voidReason} rows={3} maxLength={500} aria-required aria-invalid={voidError ? true : undefined} aria-describedby={voidError ? `${reasonId}-error` : undefined} onChange={(e) => { setVoidReason(e.target.value); }} />
          {voidError && <p id={`${reasonId}-error`} className="text-xs font-medium text-danger">{voidError}</p>}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={`Delete ${a.adjustmentNumber}?`}
        description="The draft and its attachments are removed. This cannot be undone."
        confirmLabel="Delete draft"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
    </PageContainer>
  );
}
