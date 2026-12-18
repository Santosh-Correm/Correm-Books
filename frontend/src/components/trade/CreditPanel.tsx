import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '@/app/providers/session';
import { Money } from '@/components/data-display/money';
import { StatusBadge } from '@/components/data-display/status-badge';
import { EmptyState, ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { AccountSelect } from '@/components/forms/entity-selects';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TBody, TD, TFoot, TH, THead, TR } from '@/components/ui/table';
import { formatDate, todayIso } from '@/utils/dates';
import { newIdempotencyKey } from '@/utils/ids';
import { dec, sumAmounts, toAmount } from '@/utils/money';
import type { DocFull } from './types';

export const PAYMENT_MODES = [
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'upi', label: 'UPI' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'cash', label: 'Cash' },
  { value: 'card', label: 'Card' },
  { value: 'other', label: 'Other' },
] as const;
export type PaymentMode = (typeof PAYMENT_MODES)[number]['value'];
export const paymentModeLabel = (m: string) => PAYMENT_MODES.find((x) => x.value === m)?.label ?? m;

export interface OpenDoc {
  id: string;
  number: string;
  date: string;
  dueDate: string | null;
  balance: string;
}

export interface CreditState {
  status: string;
  balance: string;
  partyId: string;
  applications: { id: string; docId: string; docNumber: string; date: string; amount: string }[];
  refunds: { id: string; date: string; amount: string; mode: string; reference: string | null; status: string; voidReason: string | null }[];
}

export interface CreditOps {
  kind: 'credit_note' | 'vendor_credit';
  resource: 'sales' | 'purchases';
  docLabel: 'Invoice' | 'Bill';
  docPath: (id: string) => string;
  refundAccountLabel: string;
  refundAccountSubtypes: string[];
  load: (id: string, signal: AbortSignal) => Promise<CreditState>;
  openDocs: (partyId: string, signal: AbortSignal) => Promise<OpenDoc[]>;
  apply: (id: string, date: string, rows: { docId: string; amount: string }[]) => Promise<unknown>;
  removeApplication: (id: string, applicationId: string) => Promise<unknown>;
  refund: (id: string, body: { date: string; amount: string; mode: PaymentMode; accountId: string; reference: string | null }, idempotencyKey: string) => Promise<unknown>;
  voidRefund: (id: string, refundId: string, reason: string) => Promise<unknown>;
}

const amountRe = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;

/** Allocate an amount over open documents: rows the user filled; the backend validates and posts. */
export function AllocationTable({ docs, values, onChange, docLabel, docPath, max }: { docs: OpenDoc[]; values: Record<string, string>; onChange: (id: string, v: string) => void; docLabel: string; docPath: (id: string) => string; max?: string }) {
  const total = sumAmounts(Object.values(values).filter((v) => amountRe.test(v)));
  const over = max !== undefined && dec(total).gt(max);
  return (
    <div className="space-y-2">
      <div className="max-h-80 overflow-auto rounded-md border border-border scrollbar-thin">
        <Table caption={`Open ${docLabel.toLowerCase()}s`}>
          <THead>
            <TR>
              <TH>{docLabel}</TH>
              <TH>Date</TH>
              <TH>Due</TH>
              <TH numeric>Balance due</TH>
              <TH numeric className="w-40">Amount to apply</TH>
            </TR>
          </THead>
          <TBody>
            {docs.map((o) => {
              const v = values[o.id] ?? '';
              const bad = v !== '' && (!amountRe.test(v) || dec(v).gt(o.balance));
              return (
                <TR key={o.id}>
                  <TD><Link to={docPath(o.id)} className="font-medium text-accent hover:underline" target="_blank" rel="noopener">{o.number}</Link></TD>
                  <TD>{formatDate(o.date)}</TD>
                  <TD>{o.dueDate ? formatDate(o.dueDate) : '—'}</TD>
                  <TD numeric><Money value={o.balance} /></TD>
                  <TD numeric>
                    <div className="flex items-center justify-end gap-1">
                      <Input
                        aria-label={`Amount to apply to ${o.number}`}
                        aria-invalid={bad || undefined}
                        inputMode="decimal"
                        value={v}
                        onChange={(e) => { onChange(o.id, e.target.value.trim()); }}
                        className="h-8 w-28 text-right tabular"
                      />
                      <Button variant="ghost" size="sm" onClick={() => { onChange(o.id, toAmount(o.balance)); }} aria-label={`Apply full balance to ${o.number}`}>Full</Button>
                    </div>
                  </TD>
                </TR>
              );
            })}
          </TBody>
          <TFoot>
            <TR>
              <TD colSpan={4}>Total to apply</TD>
              <TD numeric><Money value={total} /></TD>
            </TR>
          </TFoot>
        </Table>
      </div>
      {over && <p className="text-sm font-medium text-danger">The total is more than the available <Money value={max} />.</p>}
    </div>
  );
}

function ApplyDialog({ ops, doc, state, onClose }: { ops: CreditOps; doc: DocFull; state: CreditState; onClose: () => void }) {
  const qc = useQueryClient();
  const [date, setDate] = useState(todayIso());
  const [values, setValues] = useState<Record<string, string>>({});
  const open = useQuery({ queryKey: ['open-docs', ops.kind, state.partyId], queryFn: ({ signal }) => ops.openDocs(state.partyId, signal) });
  const rows = Object.entries(values).filter(([, v]) => amountRe.test(v) && dec(v).gt(0)).map(([docId, amount]) => ({ docId, amount }));
  const total = sumAmounts(rows.map((r) => r.amount));
  const invalid = Object.entries(values).some(([id, v]) => v !== '' && (!amountRe.test(v) || dec(v).gt(open.data?.find((o) => o.id === id)?.balance ?? '0')));
  const apply = useMutation({
    mutationFn: () => ops.apply(doc.id, date, rows),
    onSuccess: () => {
      notify.success('Credit applied');
      void qc.invalidateQueries({ queryKey: [ops.kind] });
      void qc.invalidateQueries({ queryKey: ['open-docs'] });
      onClose();
    },
    onError: (e) => { notify.error(e, 'Could not apply the credit'); },
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        size="xl"
        title={`Apply credit to ${ops.docLabel.toLowerCase()}s`}
        description={<>Available credit: <Money value={state.balance} />. The {ops.docLabel.toLowerCase()}’s balance goes down by the amount applied.</>}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button disabled={rows.length === 0 || invalid || dec(total).gt(state.balance) || !date} loading={apply.isPending} onClick={() => { apply.mutate(); }}>Apply credit</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="apply-date" required>Date applied</Label>
            <Input id="apply-date" type="date" value={date} onChange={(e) => { setDate(e.target.value); }} className="w-48" required />
          </div>
          {open.isPending && <Skeleton className="h-24 w-full" />}
          {open.error && <ErrorState error={open.error} />}
          {open.data?.length === 0 && <EmptyState title={`No open ${ops.docLabel.toLowerCase()}s`} description={`This party has no approved ${ops.docLabel.toLowerCase()}s with a balance due.`} />}
          {open.data && open.data.length > 0 && (
            <AllocationTable docs={open.data} values={values} onChange={(id, v) => { setValues((s) => ({ ...s, [id]: v })); }} docLabel={ops.docLabel} docPath={ops.docPath} max={state.balance} />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RefundDialog({ ops, doc, state, onClose }: { ops: CreditOps; doc: DocFull; state: CreditState; onClose: () => void }) {
  const qc = useQueryClient();
  const key = useRef(newIdempotencyKey());
  const [date, setDate] = useState(todayIso());
  const [amount, setAmount] = useState(toAmount(state.balance));
  const [mode, setMode] = useState<PaymentMode>('bank_transfer');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [reference, setReference] = useState('');
  const amountOk = amountRe.test(amount) && dec(amount).gt(0) && dec(amount).lte(state.balance);
  const refund = useMutation({
    mutationFn: () => ops.refund(doc.id, { date, amount, mode, accountId: accountId ?? '', reference: reference.trim() || null }, key.current),
    onSuccess: () => {
      key.current = newIdempotencyKey();
      notify.success('Refund recorded');
      void qc.invalidateQueries({ queryKey: [ops.kind] });
      onClose();
    },
    onError: (e) => { notify.error(e, 'Could not record the refund'); },
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        title="Record a refund"
        description={<>Up to <Money value={state.balance} /> can be refunded.</>}
        footer={
          <>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button disabled={!amountOk || !accountId || !date} loading={refund.isPending} onClick={() => { refund.mutate(); }}>Record refund</Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="refund-amount" required>Amount (₹)</Label>
            <Input id="refund-amount" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value.trim()); }} aria-invalid={!amountOk || undefined} className="tabular" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="refund-date" required>Date</Label>
            <Input id="refund-date" type="date" value={date} onChange={(e) => { setDate(e.target.value); }} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="refund-mode" required>Mode</Label>
            <NativeSelect id="refund-mode" value={mode} onChange={(e) => { setMode(e.target.value as PaymentMode); }}>
              {PAYMENT_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </NativeSelect>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="refund-account" required>{ops.refundAccountLabel}</Label>
            <AccountSelect id="refund-account" subtypes={ops.refundAccountSubtypes} value={accountId} onChange={(v) => { setAccountId(v); }} placeholder="Choose an account" />
          </div>
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <Label htmlFor="refund-ref">Reference</Label>
            <Input id="refund-ref" value={reference} onChange={(e) => { setReference(e.target.value); }} maxLength={100} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Applications and refunds of a credit note / vendor credit. */
export function CreditPanel({ ops, doc }: { ops: CreditOps; doc: DocFull }) {
  const { can } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [ops.kind, doc.id, 'credit'], queryFn: ({ signal }) => ops.load(doc.id, signal) });
  const [dialog, setDialog] = useState<'apply' | 'refund' | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [voiding, setVoiding] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const refresh = () => { void qc.invalidateQueries({ queryKey: [ops.kind] }); };
  const remove = useMutation({
    mutationFn: (appId: string) => ops.removeApplication(doc.id, appId),
    onSuccess: () => { notify.success('Application removed'); setRemoving(null); refresh(); },
    onError: (e) => { notify.error(e, 'Could not remove the application'); setRemoving(null); },
  });
  const voidRefund = useMutation({
    mutationFn: (refundId: string) => ops.voidRefund(doc.id, refundId, voidReason.trim()),
    onSuccess: () => { notify.success('Refund voided'); setVoiding(null); setVoidReason(''); refresh(); },
    onError: (e) => { notify.error(e, 'Could not void the refund'); },
  });
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const s = q.data;
  const usable = s.status === 'open' && dec(s.balance).gt(0);
  return (
    <div className="space-y-6">
      {!usable && s.status === 'draft' && <InlineAlert tone="info">Approve the credit before applying or refunding it.</InlineAlert>}
      <Card>
        <CardHeader
          title={`Applied to ${ops.docLabel.toLowerCase()}s`}
          description={<>Remaining credit <Money value={s.balance} /></>}
          action={usable && can(ops.resource, 'edit') && <Button size="sm" onClick={() => { setDialog('apply'); }}>Apply to {ops.docLabel.toLowerCase()}s</Button>}
        />
        <CardBody className="px-0 pb-0">
          {s.applications.length === 0 ? (
            <EmptyState title="Not applied yet" className="py-6" />
          ) : (
            <Table caption="Credit applications">
              <THead><TR><TH>{ops.docLabel}</TH><TH>Date</TH><TH numeric>Amount</TH><TH><span className="sr-only">Actions</span></TH></TR></THead>
              <TBody>
                {s.applications.map((a) => (
                  <TR key={a.id}>
                    <TD><Link to={ops.docPath(a.docId)} className="font-medium text-accent hover:underline">{a.docNumber}</Link></TD>
                    <TD>{formatDate(a.date)}</TD>
                    <TD numeric><Money value={a.amount} /></TD>
                    <TD className="text-right">
                      {can(ops.resource, 'edit') && <Button variant="ghost" size="sm" onClick={() => { setRemoving(a.id); }}>Remove<span className="sr-only"> application to {a.docNumber}</span></Button>}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Refunds" action={usable && can(ops.resource, 'create') && <Button size="sm" variant="secondary" onClick={() => { setDialog('refund'); }}>Record refund</Button>} />
        <CardBody className="px-0 pb-0">
          {s.refunds.length === 0 ? (
            <EmptyState title="No refunds" className="py-6" />
          ) : (
            <Table caption="Refunds">
              <THead><TR><TH>Date</TH><TH>Mode</TH><TH>Reference</TH><TH>Status</TH><TH numeric>Amount</TH><TH><span className="sr-only">Actions</span></TH></TR></THead>
              <TBody>
                {s.refunds.map((r) => (
                  <TR key={r.id}>
                    <TD>{formatDate(r.date)}</TD>
                    <TD>{paymentModeLabel(r.mode)}</TD>
                    <TD>{r.reference ?? '—'}</TD>
                    <TD><StatusBadge status={r.status} />{r.voidReason && <span className="ml-2 text-xs text-muted-foreground">{r.voidReason}</span>}</TD>
                    <TD numeric><Money value={r.amount} /></TD>
                    <TD className="text-right">{r.status !== 'void' && can(ops.resource, 'approve') && <Button variant="ghost" size="sm" onClick={() => { setVoiding(r.id); }}>Void<span className="sr-only"> refund of {formatDate(r.date)}</span></Button>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardBody>
      </Card>
      {dialog === 'apply' && <ApplyDialog ops={ops} doc={doc} state={s} onClose={() => { setDialog(null); }} />}
      {dialog === 'refund' && <RefundDialog ops={ops} doc={doc} state={s} onClose={() => { setDialog(null); }} />}
      <ConfirmDialog open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null); }} title="Remove this application?" description={`The ${ops.docLabel.toLowerCase()} becomes due again for this amount.`} confirmLabel="Remove" pending={remove.isPending} onConfirm={() => { if (removing) remove.mutate(removing); }} />
      <ConfirmDialog open={!!voiding} onOpenChange={(o) => { if (!o) { setVoiding(null); setVoidReason(''); } }} title="Void this refund?" description="Its ledger posting is reversed and the amount returns to the credit balance." confirmLabel="Void refund" pending={voidRefund.isPending} confirmDisabled={!voidReason.trim()} onConfirm={() => { if (voiding) voidRefund.mutate(voiding); }}>
        <div className="mt-3 flex flex-col gap-1.5">
          <Label htmlFor="void-refund-reason" required>Reason</Label>
          <Textarea id="void-refund-reason" value={voidReason} onChange={(e) => { setVoidReason(e.target.value); }} rows={2} required />
        </div>
      </ConfirmDialog>
    </div>
  );
}
