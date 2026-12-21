import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { asApiError } from '@/api/errors';
import { useSession } from '@/app/providers/session';
import { ErrorState, InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApprovedDocumentIcon, DownloadIcon, PendingIcon, VoidIcon } from '@/constants/icons';
import { formatDateTime } from '@/utils/dates';
import { gstApi, gstFiles, IRN_CANCEL_REASONS, keys, type EInvoiceDocumentType, type EInvoiceRecord } from '../api';

const DOC_LABEL: Record<EInvoiceDocumentType, string> = { invoice: 'invoice', credit_note: 'credit note' };

export function EInvoiceStatusBadge({ record }: { record: EInvoiceRecord | null }) {
  if (!record) {
    return (
      <Badge tone="neutral">
        <PendingIcon aria-hidden="true" />
        No IRN recorded
      </Badge>
    );
  }
  return record.status === 'active' ? (
    <Badge tone="success">
      <ApprovedDocumentIcon aria-hidden="true" />
      IRN recorded
    </Badge>
  ) : (
    <Badge tone="danger">
      <VoidIcon aria-hidden="true" />
      IRN cancelled
    </Badge>
  );
}

/** IRN shown in full but breakable, in a monospace font. */
export function IrnText({ irn }: { irn: string }) {
  return <span className="font-mono text-xs break-all text-foreground">{irn}</span>;
}

/** The e-invoice JSON for one document and what the IRP would reject in it. */
export function PrepareJsonDialog({ open, onOpenChange, type, id, number }: { open: boolean; onOpenChange: (o: boolean) => void; type: EInvoiceDocumentType; id: string; number: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent title={`e-Invoice JSON for ${number}`} description="INV-01 schema 1.1, for you to upload on the Invoice Registration Portal (IRP)." size="lg">
          <PrepareJson type={type} id={id} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function PrepareJson({ type, id }: { type: EInvoiceDocumentType; id: string }) {
  const { can } = useSession();
  const q = useQuery({ queryKey: keys.eInvoicePayload(type, id), queryFn: ({ signal }) => gstApi.eInvoicePayload(type, id, signal) });
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} title="Could not prepare the JSON" />;
  if (!q.data) return <div className="space-y-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-40 w-full" /></div>;
  const p = q.data;
  return (
    <div className="space-y-4">
      {p.ready ? (
        <InlineAlert tone="success" title="No problems found">The JSON has the details the IRP needs. The IRP still validates it when you upload it.</InlineAlert>
      ) : (
        <InlineAlert tone="warning" title={`${String(p.problems.length)} problem${p.problems.length === 1 ? '' : 's'} the IRP would reject`}>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {p.problems.map((x) => <li key={x.field}>{x.message}</li>)}
          </ul>
        </InlineAlert>
      )}
      <details className="rounded-md border border-border">
        <summary className="cursor-pointer px-3 py-2 text-sm font-medium text-foreground">Show the JSON</summary>
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be reachable by keyboard (axe scrollable-region-focusable) */}
        <pre className="max-h-80 overflow-auto border-t border-border bg-surface-muted px-3 py-2 font-mono text-xs text-foreground" tabIndex={0} aria-label="e-Invoice JSON">
          {p.json}
        </pre>
      </details>
      <p className="text-xs text-muted-foreground">{p.note}</p>
      {can('gst', 'export') && (
        <div className="flex justify-end border-t border-border pt-4">
          <Button asChild icon={<DownloadIcon />}>
            <a href={gstFiles.eInvoiceJson(type, id)} download>Download JSON</a>
          </Button>
        </div>
      )}
    </div>
  );
}

const IRN_INPUT = /^[0-9a-f]{64}$/;
const recordSchema = z.object({
  irn: z
    .string()
    .transform((v) => v.replace(/\s+/g, '').toLowerCase())
    .refine((v) => IRN_INPUT.test(v), 'An IRN has 64 characters, digits 0–9 and letters a–f, exactly as shown on the IRP'),
  ackNumber: z
    .string()
    .transform((v) => v.replace(/\s+/g, ''))
    .refine((v) => /^[0-9]{1,20}$/.test(v), 'The acknowledgement number has digits only'),
  ackDate: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Enter the acknowledgement date and time shown on the IRP'),
  signedQrCode: z.string().trim().max(8000, 'At most 8000 characters'),
});

/** Record the IRN the user received from the IRP for a document. */
export function RecordIrnDialog({ open, onOpenChange, type, id, number }: { open: boolean; onOpenChange: (o: boolean) => void; type: EInvoiceDocumentType; id: string; number: string }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent title={`Record IRN for ${number}`} description="Enter the details exactly as the IRP shows them. CORREM BOOKS is not connected to the IRP and cannot verify them." size="lg">
          <RecordIrnForm type={type} id={id} number={number} onDone={() => { onOpenChange(false); }} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function RecordIrnForm({ type, id, number, onDone }: { type: EInvoiceDocumentType; id: string; number: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, setError, formState: { errors } } = useForm<z.input<typeof recordSchema>, unknown, z.output<typeof recordSchema>>({
    resolver: zodResolver(recordSchema),
    defaultValues: { irn: '', ackNumber: '', ackDate: '', signedQrCode: '' },
    mode: 'onTouched',
  });
  const save = useMutation({
    mutationFn: (v: z.output<typeof recordSchema>) =>
      gstApi.recordIrn({ documentType: type, documentId: id, irn: v.irn, ackNumber: v.ackNumber, ackDate: v.ackDate, signedQrCode: v.signedQrCode || null }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.eInvoices });
      notify.success('IRN recorded', `${number} · entered manually`);
      onDone();
    },
    onError: (err) => {
      const e = asApiError(err);
      const attached = applyServerErrors(err, setError);
      setFormError(attached === 0 ? e.message : 'Some details need attention. They are marked below.');
    },
  });
  return (
    <form noValidate className="space-y-4" onSubmit={(e) => void handleSubmit((v) => { setFormError(null); save.mutate(v); })(e)}>
      {formError && <InlineAlert tone="danger" title="Not recorded">{formError}</InlineAlert>}
      <FormField label="IRN" required error={errors.irn?.message} hint="Invoice Reference Number: 64 characters (0–9, a–f). Spaces are removed.">
        {(f) => <Textarea {...f} {...register('irn')} rows={2} className="font-mono text-xs" autoComplete="off" spellCheck={false} />}
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Acknowledgement number" required error={errors.ackNumber?.message}>
          {(f) => <Input {...f} {...register('ackNumber')} inputMode="numeric" maxLength={30} className="font-mono" autoComplete="off" />}
        </FormField>
        <FormField label="Acknowledgement date" required error={errors.ackDate?.message} hint="India time, as on the IRP.">
          {(f) => <Input {...f} {...register('ackDate')} type="datetime-local" />}
        </FormField>
      </div>
      <FormField label="Signed QR code" error={errors.signedQrCode?.message} hint="Optional: the signed QR code text the IRP returned.">
        {(f) => <Textarea {...f} {...register('signedQrCode')} rows={3} className="font-mono text-xs" autoComplete="off" spellCheck={false} />}
      </FormField>
      <p className="text-xs text-muted-foreground">
        While the IRN is active, the {DOC_LABEL[type]} cannot be voided: cancel the IRN on the IRP first and record the cancellation here.
      </p>
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="secondary" onClick={onDone} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" loading={save.isPending}>Record IRN</Button>
      </div>
    </form>
  );
}

const cancelSchema = z.object({
  reason: z.enum(['1', '2', '3', '4'], 'Choose the reason given on the IRP'),
  remarks: z.string().trim().min(1, 'Enter the remarks given on the IRP').max(100, 'At most 100 characters'),
});

/** Record that the IRN was cancelled on the IRP. */
export function RecordCancellationDialog({ open, onOpenChange, record }: { open: boolean; onOpenChange: (o: boolean) => void; record: EInvoiceRecord }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent title={`Record IRN cancellation for ${record.documentNumber}`} description="Record what you did on the IRP. Nothing is cancelled on the IRP from here.">
          <CancellationForm record={record} onDone={() => { onOpenChange(false); }} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function CancellationForm({ record, onDone }: { record: EInvoiceRecord; onDone: () => void }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, setError, formState: { errors } } = useForm<z.input<typeof cancelSchema>, unknown, z.output<typeof cancelSchema>>({
    resolver: zodResolver(cancelSchema),
    defaultValues: { reason: '2', remarks: '' },
    mode: 'onTouched',
  });
  const save = useMutation({
    mutationFn: (v: z.output<typeof cancelSchema>) => gstApi.recordIrnCancellation(record.id, { version: record.version, reason: v.reason, remarks: v.remarks }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.eInvoices });
      notify.success('IRN cancellation recorded', record.documentNumber);
      onDone();
    },
    onError: (err) => {
      const e = asApiError(err);
      const attached = applyServerErrors(err, setError);
      setFormError(attached === 0 ? e.message : 'Some details need attention. They are marked below.');
    },
  });
  return (
    <form noValidate className="space-y-4" onSubmit={(e) => void handleSubmit((v) => { setFormError(null); save.mutate(v); })(e)}>
      {formError && <InlineAlert tone="danger" title="Not recorded">{formError}</InlineAlert>}
      <InlineAlert tone="info">
        The IRP allows cancelling an IRN only within 24 hours of generating it. After that, issue a credit note instead. CORREM BOOKS does not check this.
      </InlineAlert>
      <div className="text-sm">
        <span className="text-muted-foreground">IRN </span>
        <IrnText irn={record.irn} />
      </div>
      <FormField label="Reason" required error={errors.reason?.message}>
        {(f) => (
          <NativeSelect {...f} {...register('reason')}>
            {IRN_CANCEL_REASONS.map((r) => <option key={r.value} value={r.value}>{`${r.value} – ${r.label}`}</option>)}
          </NativeSelect>
        )}
      </FormField>
      <FormField label="Remarks" required error={errors.remarks?.message}>
        {(f) => <Input {...f} {...register('remarks')} maxLength={100} autoComplete="off" />}
      </FormField>
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="secondary" onClick={onDone} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" variant="destructive" loading={save.isPending}>Record cancellation</Button>
      </div>
    </form>
  );
}

/**
 * e-Invoice panel on an invoice or credit note: the recorded IRN (entered by a
 * user, never verified), and the actions to prepare the JSON, record an IRN or
 * its cancellation. Shown only to roles that can see GST, and only when
 * e-invoicing applies to the document or it already has records.
 */
export function EInvoicePanel({ type, id, docStatus }: { type: EInvoiceDocumentType; id: string; /** Refetches when the document's status changes (approved, voided …). */ docStatus: string }) {
  const { can } = useSession();
  const allowed = can('gst', 'view');
  const q = useQuery({ queryKey: [...keys.eInvoiceStatus(type, id), docStatus], queryFn: ({ signal }) => gstApi.eInvoiceStatus(type, id, signal), enabled: allowed });
  const [dialog, setDialog] = useState<'json' | 'record' | 'cancel' | null>(null);
  if (!allowed || !q.data) return null;
  const s = q.data;
  if (s.records.length === 0 && !(s.enabled && s.applicable)) return null;
  const active = s.active;
  const latest = active ?? s.records[0] ?? null;
  const close = (o: boolean) => { if (!o) setDialog(null); };

  return (
    <Card>
      <CardHeader
        title="e-Invoice"
        description="IRN details as entered by your team — entered manually, not verified with the Invoice Registration Portal."
        action={<EInvoiceStatusBadge record={latest} />}
      />
      <CardBody className="space-y-4">
        {latest && (
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
            <div className="sm:col-span-3">
              <dt className="text-xs text-muted-foreground">IRN</dt>
              <dd><IrnText irn={latest.irn} /></dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Ack no.</dt>
              <dd className="font-mono text-foreground">{latest.ackNumber}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Ack date</dt>
              <dd className="text-foreground">{formatDateTime(latest.ackDate)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Recorded by</dt>
              <dd className="text-foreground">{latest.recordedBy}</dd>
            </div>
            {latest.status === 'cancelled' && (
              <div className="sm:col-span-3">
                <dt className="text-xs text-muted-foreground">Cancellation</dt>
                <dd className="text-foreground">
                  {latest.cancelReasonLabel ?? latest.cancelReason}
                  {latest.cancelRemarks ? ` — ${latest.cancelRemarks}` : ''}
                  {latest.cancelledAt ? ` · recorded ${formatDateTime(latest.cancelledAt)}${latest.cancelledBy ? ` by ${latest.cancelledBy}` : ''}` : ''}
                </dd>
              </div>
            )}
          </dl>
        )}
        {!s.applicable && s.reasons.length > 0 && <p className="text-xs text-muted-foreground">{s.reasons.join(' ')}</p>}
        <div className="flex flex-wrap gap-2">
          {s.applicable && !active && (
            <Button variant="outline" size="sm" onClick={() => { setDialog('json'); }}>Prepare e-invoice JSON</Button>
          )}
          {s.canRecord && can('gst', 'edit') && (
            <Button variant="secondary" size="sm" onClick={() => { setDialog('record'); }}>Record IRN</Button>
          )}
          {active && can('gst', 'edit') && (
            <Button variant="outline" size="sm" onClick={() => { setDialog('cancel'); }}>Record IRN cancellation</Button>
          )}
        </div>
      </CardBody>
      <PrepareJsonDialog open={dialog === 'json'} onOpenChange={close} type={type} id={id} number={s.documentNumber} />
      <RecordIrnDialog open={dialog === 'record'} onOpenChange={close} type={type} id={id} number={s.documentNumber} />
      {active && <RecordCancellationDialog open={dialog === 'cancel'} onOpenChange={close} record={active} />}
    </Card>
  );
}
