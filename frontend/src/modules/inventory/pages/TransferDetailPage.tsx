import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { ApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { AttachmentsPanel } from '@/components/common/attachments-panel';
import { AuditTrail } from '@/components/common/audit-trail';
import { isStockProblem, StockProblemAlert } from '@/components/common/stock-problem';
import { DescriptionList } from '@/components/data-display/description-list';
import { StatusBadge } from '@/components/data-display/status-badge';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { PageContainer, PageHeader, PageLoader } from '@/components/layout/page';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Input, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TBody, TD, TH, THead, TR } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CheckIcon, DeleteIcon, EditIcon, SendIcon, TransferIcon, VoidIcon } from '@/constants/icons';
import { formatDate, formatDateTime, todayIso } from '@/utils/dates';
import { formatQuantity } from '@/utils/money';
import { stockKeys, transferApi, TRANSFER_STATUSES, type TransferOrder } from '../stock-api';

const BASE = '/inventory/transfer-orders';
const dash = <span className="text-muted-foreground">—</span>;
const statusLabel = (s: string) => TRANSFER_STATUSES.find((x) => x.value === s)?.label ?? s;

/** Error carried from the form when "Save and initiate / transfer" saved the draft but the move was refused. */
function followUpOf(state: unknown): ApiError | null {
  if (!state || typeof state !== 'object' || !('followUp' in state)) return null;
  const f = (state as { followUp?: { status?: number; code?: string; message?: string; details?: unknown } }).followUp;
  return f ? new ApiError(f.status ?? 422, f.code ?? 'BUSINESS_RULE_VIOLATION', f.message ?? 'Not moved', f.details) : null;
}

/** One transfer order: draft → in transit → transferred (or void), with files and history. Posts nothing. */
export default function TransferDetailPage() {
  const { id = '' } = useParams();
  const [deleted, setDeleted] = useState(false);
  const q = useQuery({ queryKey: stockKeys.transfer(id), queryFn: ({ signal }) => transferApi.get(id, signal), enabled: !deleted });
  if (q.isPending) return <PageLoader />;
  if (q.error) return <PageContainer><ErrorState error={q.error} onRetry={() => void q.refetch()} /></PageContainer>;
  return <TransferView t={q.data} onDeleted={() => { setDeleted(true); }} />;
}

type Pending = 'initiate' | 'transfer' | 'receive' | 'void' | 'delete' | null;

function TransferView({ t, onDeleted }: { t: TransferOrder; onDeleted: () => void }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const reasonId = useId();
  const dateId = useId();
  const [tab, setTab] = useState('details');
  const [confirm, setConfirm] = useState<Pending>(null);
  const [reason, setReason] = useState('');
  const [receivedDate, setReceivedDate] = useState(() => (todayIso() < t.transferDate ? t.transferDate : todayIso()));
  const [inputError, setInputError] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(() => followUpOf(location.state));

  const done = (next: TransferOrder, message: string) => {
    setProblem(null);
    setConfirm(null);
    setReason('');
    qc.setQueryData(stockKeys.transfer(next.id), next);
    void qc.invalidateQueries({ queryKey: stockKeys.all });
    void qc.invalidateQueries({ queryKey: ['items'] });
    notify.success(message, next.transferNumber);
  };
  const failed = (e: unknown, what: string) => {
    setConfirm(null);
    if (isStockProblem(e)) setProblem(e);
    else notify.error(e, `Could not ${what}`);
  };
  const run = useMutation({
    mutationFn: (action: Exclude<Pending, 'delete' | null>) => {
      if (action === 'initiate') return transferApi.initiate(t.id, t.version);
      if (action === 'transfer') return transferApi.transfer(t.id, t.version);
      if (action === 'receive') return transferApi.receive(t.id, t.version, receivedDate);
      return transferApi.void(t.id, t.version, reason.trim());
    },
    onSuccess: (next, action) => {
      done(next, action === 'initiate' ? 'Transfer initiated · goods in transit' : action === 'transfer' ? 'Goods transferred' : action === 'receive' ? 'Goods received' : 'Transfer order voided');
    },
    onError: (e, action) => { failed(e, action === 'void' ? 'void the transfer order' : action === 'receive' ? 'receive the goods' : 'move the goods'); },
  });
  const remove = useMutation({
    mutationFn: () => transferApi.remove(t.id),
    onSuccess: () => {
      onDeleted();
      notify.success('Draft transfer order deleted', t.transferNumber);
      void qc.invalidateQueries({ queryKey: stockKeys.transfers });
      void navigate(BASE, { replace: true });
    },
    onError: (e) => { failed(e, 'delete the transfer order'); },
  });

  const canMove = can('items', 'edit');
  const draft = t.status === 'draft';
  const route = `${t.fromWarehouse.name} → ${t.toWarehouse.name}`;
  return (
    <PageContainer>
      <PageHeader
        title={t.transferNumber}
        documentTitle={`${t.transferNumber} · Transfer orders`}
        breadcrumbs={[{ label: 'Transfer orders', to: BASE }, { label: t.transferNumber }]}
        status={<StatusBadge status={t.status} label={statusLabel(t.status)} />}
        description={`${route} · ${formatDate(t.transferDate)}`}
        actions={
          <>
            {draft && canMove && (
              <Button variant="outline" asChild icon={<EditIcon />}>
                <Link to={`${BASE}/${t.id}/edit`}>Edit</Link>
              </Button>
            )}
            {draft && canMove && <Button icon={<SendIcon />} onClick={() => { setConfirm('initiate'); }}>Initiate transfer</Button>}
            {draft && canMove && <Button variant="secondary" icon={<TransferIcon />} onClick={() => { setConfirm('transfer'); }}>Transfer now</Button>}
            {t.status === 'in_transit' && canMove && (
              <Button icon={<CheckIcon />} onClick={() => { setInputError(null); setConfirm('receive'); }}>
                Receive goods
              </Button>
            )}
            {(t.status === 'in_transit' || t.status === 'transferred') && canMove && (
              <Button variant="outline" icon={<VoidIcon />} onClick={() => { setInputError(null); setConfirm('void'); }}>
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
      {t.status === 'in_transit' && (
        <InlineAlert tone="info" className="mb-6" title="Goods in transit">
          The goods left {t.fromWarehouse.name} on {formatDate(t.transferDate)} and are not in {t.toWarehouse.name} until you receive them. They still count in the item’s total stock and value.
        </InlineAlert>
      )}
      {t.status === 'void' && (
        <InlineAlert tone="warning" className="mb-6" title="This transfer order is void">
          Voided {formatDateTime(t.voidedAt)}. {t.voidReason ? `Reason: ${t.voidReason}.` : ''} Its stock movements were removed.
        </InlineAlert>
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList label="Transfer order sections">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="files">Attachments</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="details">
          <div className="space-y-6">
            <Card>
              <CardHeader title="Details" description="A transfer moves quantities between your warehouses and posts nothing to the ledger." />
              <CardBody>
                <DescriptionList
                  columns={3}
                  items={[
                    { label: 'Transfer date', value: formatDate(t.transferDate) },
                    { label: 'Received date', value: t.receivedDate ? formatDate(t.receivedDate) : dash },
                    { label: 'Status', value: statusLabel(t.status) },
                    { label: 'From warehouse', value: t.fromWarehouse.name },
                    { label: 'To warehouse', value: t.toWarehouse.name },
                    { label: 'Initiated', value: t.initiatedAt ? formatDateTime(t.initiatedAt) : dash },
                    { label: 'Received', value: t.receivedAt ? formatDateTime(t.receivedAt) : dash },
                    { label: 'Created', value: formatDateTime(t.createdAt) },
                    ...(t.reason ? [{ label: 'Reason', value: <span className="whitespace-pre-line">{t.reason}</span>, wide: true }] : []),
                  ]}
                />
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Items" />
              <Table caption={`Lines of ${t.transferNumber}`}>
                <THead>
                  <TR>
                    <TH>#</TH>
                    <TH>Item</TH>
                    <TH numeric>Quantity</TH>
                    <TH>Description</TH>
                  </TR>
                </THead>
                <TBody>
                  {t.lines.map((l) => (
                    <TR key={l.id}>
                      <TD className="text-muted-foreground">{l.lineNumber}</TD>
                      <TD>
                        <Link to={`/inventory/items/${l.item.id}`} className="font-medium text-accent hover:underline">{l.item.name}</Link>
                        {l.item.sku && <span className="block font-mono text-xs text-muted-foreground">SKU {l.item.sku}</span>}
                      </TD>
                      <TD numeric className="tabular">{formatQuantity(l.quantity)}{l.item.unit ? ` ${l.item.unit}` : ''}</TD>
                      <TD className="text-muted-foreground">{l.description ?? ''}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Card>
          </div>
        </TabsContent>
        <TabsContent value="files">{tab === 'files' && <AttachmentsPanel entityType="transfer_order" entityId={t.id} resource="items" />}</TabsContent>
        <TabsContent value="history">{tab === 'history' && <AuditTrail entityType="transfer_order" entityId={t.id} />}</TabsContent>
      </Tabs>

      <ConfirmDialog
        open={confirm === 'initiate'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={`Initiate ${t.transferNumber}?`}
        description={`The goods leave ${t.fromWarehouse.name} on ${formatDate(t.transferDate)} and stay in transit until you receive them in ${t.toWarehouse.name}. Refused if ${t.fromWarehouse.name} does not hold enough stock on that date.`}
        confirmLabel="Initiate transfer"
        tone="primary"
        pending={run.isPending}
        onConfirm={() => { run.mutate('initiate'); }}
      />
      <ConfirmDialog
        open={confirm === 'transfer'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={`Transfer ${t.transferNumber} now?`}
        description={`The goods move from ${t.fromWarehouse.name} to ${t.toWarehouse.name} on ${formatDate(t.transferDate)}, in one step.`}
        confirmLabel="Transfer now"
        tone="primary"
        pending={run.isPending}
        onConfirm={() => { run.mutate('transfer'); }}
      />
      <ConfirmDialog
        open={confirm === 'receive'}
        onOpenChange={(o) => { if (!o) { setConfirm(null); setInputError(null); } }}
        title={`Receive ${t.transferNumber} in ${t.toWarehouse.name}?`}
        description="The goods arrive in the destination warehouse on the date you give (not before the transfer date)."
        confirmLabel="Receive goods"
        tone="primary"
        pending={run.isPending}
        onConfirm={() => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedDate)) { setInputError('Enter the date the goods arrived.'); return; }
          if (receivedDate < t.transferDate) { setInputError(`Cannot be before the transfer date (${formatDate(t.transferDate)}).`); return; }
          setInputError(null);
          run.mutate('receive');
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={dateId} required>Received date</Label>
          <Input id={dateId} type="date" value={receivedDate} min={t.transferDate} aria-required aria-invalid={inputError ? true : undefined} aria-describedby={inputError ? `${dateId}-error` : undefined} onChange={(e) => { setReceivedDate(e.target.value); }} />
          {inputError && <p id={`${dateId}-error`} className="text-xs font-medium text-danger">{inputError}</p>}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'void'}
        onOpenChange={(o) => { if (!o) { setConfirm(null); setInputError(null); } }}
        title={`Void ${t.transferNumber}?`}
        description={`Its stock movements are removed: the goods count in ${t.fromWarehouse.name} again. Refused if ${t.toWarehouse.name} has already used them.`}
        confirmLabel="Void transfer order"
        pending={run.isPending}
        onConfirm={() => {
          if (reason.trim().length < 3) { setInputError('Give a reason of at least 3 characters.'); return; }
          setInputError(null);
          run.mutate('void');
        }}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={reasonId} required>Reason</Label>
          <Textarea id={reasonId} value={reason} rows={3} maxLength={500} aria-required aria-invalid={inputError ? true : undefined} aria-describedby={inputError ? `${reasonId}-error` : undefined} onChange={(e) => { setReason(e.target.value); }} />
          {inputError && <p id={`${reasonId}-error`} className="text-xs font-medium text-danger">{inputError}</p>}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => { if (!o) setConfirm(null); }}
        title={`Delete ${t.transferNumber}?`}
        description="The draft and its attachments are removed. This cannot be undone."
        confirmLabel="Delete draft"
        pending={remove.isPending}
        onConfirm={() => { remove.mutate(); }}
      />
    </PageContainer>
  );
}
