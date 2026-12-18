import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { asApiError } from '@/api/errors';
import { useGstStates } from '@/components/forms/entity-selects';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { Badge } from '@/components/ui/badge';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, Textarea } from '@/components/ui/input';
import { ApprovedDocumentIcon, PendingIcon, WarningIcon } from '@/constants/icons';
import { formatDate, formatDateTime, todayIso } from '@/utils/dates';
import { documentPath, gstApi, keys, RETURN_LABELS, type FilingRecord, type ReturnType, type ReturnWarning } from '../api';

/** "27-Maharashtra" style place of supply label from the GST state list. */
export function useStateLabel(): (code: string) => string {
  const states = useGstStates();
  return (code) => {
    const s = states.data?.find((x) => x.code === code);
    return s ? `${code} – ${s.name}` : code;
  };
}

/** The honest statement shown on every return page. */
export function NotFiledFromHereNote({ id, children }: { id: string; children?: ReactNode }) {
  return (
    <div role="note" aria-labelledby={id} className="mb-6 flex gap-3 rounded-lg border border-warning/40 bg-warning-soft px-5 py-4 text-sm">
      <WarningIcon className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
      <div className="text-foreground-secondary">
        <p id={id} className="font-semibold text-foreground">Prepared from your books — not filed from CORREM BOOKS</p>
        <p className="mt-1">
          CORREM BOOKS is not connected to the GST portal: nothing is uploaded, filed or verified from here. File the return on the GST portal (or through your tax
          practitioner) and record the filing here. {children}
        </p>
      </div>
    </div>
  );
}

/** Filing status of one return in one period. */
export function FilingBadge({ filing }: { filing: FilingRecord | null }) {
  if (!filing) {
    return (
      <Badge tone="neutral">
        <PendingIcon aria-hidden="true" />
        Not recorded as filed
      </Badge>
    );
  }
  return (
    <Badge tone="success">
      <ApprovedDocumentIcon aria-hidden="true" />
      Recorded as filed {formatDate(filing.filedOn)}
    </Badge>
  );
}

/** Who recorded the filing, and that it is the user's statement, not a portal response. */
export function FilingDetails({ filing, changedSections }: { filing: FilingRecord; changedSections?: string[] | undefined }) {
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">Filed on</dt>
          <dd className="font-medium text-foreground">{formatDate(filing.filedOn)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">ARN</dt>
          <dd className="font-mono text-foreground">{filing.arn ?? 'Not entered'}</dd>
        </div>
        {filing.notes && (
          <div className="sm:col-span-2">
            <dt className="text-xs text-muted-foreground">Notes</dt>
            <dd className="whitespace-pre-line text-foreground">{filing.notes}</dd>
          </div>
        )}
      </dl>
      <p className="text-xs text-muted-foreground">
        Recorded by {filing.recordedBy} on {formatDateTime(filing.recordedAt)} — entered manually, not verified with the GST portal.
      </p>
      {changedSections && changedSections.length > 0 && (
        <InlineAlert tone="warning" title="Changed since it was recorded as filed">
          The books now give different figures for: {changedSections.join(', ')}. If the filed return was right, look for documents dated in this period that were approved,
          edited or voided after filing; otherwise correct it in a later return or by amendment on the GST portal.
        </InlineAlert>
      )}
    </div>
  );
}

/** Warnings from the server, each linked to its document when there is one. */
export function ReturnWarnings({ warnings }: { warnings: readonly ReturnWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <InlineAlert tone="warning" title={`${String(warnings.length)} thing${warnings.length === 1 ? '' : 's'} to review before filing`}>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {warnings.map((w, i) => {
          const to = documentPath(w.documentType, w.documentId);
          return (
            <li key={`${w.code}-${w.documentId ?? ''}-${String(i)}`}>
              {w.message}
              {to && w.documentNumber && (
                <>
                  {' '}
                  <Link to={to} className="font-medium text-accent underline underline-offset-2 hover:decoration-2">
                    Open {w.documentNumber}
                  </Link>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </InlineAlert>
  );
}

const ARN = /^[A-Z0-9]{15}$/;
const filingSchema = (periodEnd: string, today: string) =>
  z.object({
    filedOn: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date you filed the return')
      .refine((v) => v >= periodEnd, `A return can only be filed after the period ends (${formatDate(periodEnd)})`)
      .refine((v) => v <= today, 'The filing date cannot be in the future'),
    arn: z
      .string()
      .transform((v) => v.replace(/\s+/g, '').toUpperCase())
      .refine((v) => v === '' || ARN.test(v), 'An ARN has 15 letters and digits, as shown on the GST portal'),
    notes: z.string().trim().max(1000, 'At most 1000 characters'),
  });

/** "Mark as filed": records the user's statement that they filed the return on the GST portal. */
export function MarkFiledDialog({
  open,
  onOpenChange,
  returnType,
  period,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  returnType: ReturnType;
  period: { from: string; to: string; label: string };
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent
          title={`Record ${RETURN_LABELS[returnType]} for ${period.label} as filed`}
          description="Records that you filed this return on the GST portal. CORREM BOOKS does not file or verify returns."
        >
          <MarkFiledForm returnType={returnType} period={period} onDone={() => { onOpenChange(false); }} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function MarkFiledForm({ returnType, period, onDone }: { returnType: ReturnType; period: { from: string; to: string; label: string }; onDone: () => void }) {
  const qc = useQueryClient();
  const today = todayIso();
  const schema = filingSchema(period.to, today);
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, setError, formState: { errors } } = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { filedOn: today >= period.to ? today : '', arn: '', notes: '' },
    mode: 'onTouched',
  });
  const save = useMutation({
    mutationFn: (v: z.output<typeof schema>) => gstApi.recordFiling({ returnType, from: period.from, to: period.to, filedOn: v.filedOn, arn: v.arn || null, notes: v.notes || null }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.returns });
      notify.success(`${RETURN_LABELS[returnType]} recorded as filed`, `${period.label} · entered manually`);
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
      {returnType === 'gstr1' && (
        <InlineAlert tone="info">
          While GSTR-1 for {period.label} is recorded as filed, invoices and credit notes dated in the period cannot be approved or voided. You can undo the record if it
          was entered by mistake.
        </InlineAlert>
      )}
      <FormField label="Filed on" required error={errors.filedOn?.message} hint="The date shown on the GST portal's acknowledgement.">
        {(f) => <Input {...f} {...register('filedOn')} type="date" min={period.to} max={today} className="w-44" />}
      </FormField>
      <FormField label="ARN" error={errors.arn?.message} hint="Acknowledgement reference number from the GST portal (optional), e.g. AA2711260123456.">
        {(f) => <Input {...f} {...register('arn')} maxLength={20} className="font-mono uppercase" autoComplete="off" />}
      </FormField>
      <FormField label="Notes" error={errors.notes?.message}>
        {(f) => <Textarea {...f} {...register('notes')} rows={2} maxLength={1000} />}
      </FormField>
      <p className="text-xs text-muted-foreground">The figures prepared now are kept with the record, so later changes to the books can be pointed out.</p>
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="secondary" onClick={onDone} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" loading={save.isPending}>Record as filed</Button>
      </div>
    </form>
  );
}

/** Undo a filing record entered by mistake (audited). */
export function UndoFilingButton({ filing, label }: { filing: FilingRecord; label: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const undo = useMutation({
    mutationFn: () => gstApi.undoFiling(filing.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.returns });
      notify.success('Filing record removed', label);
      setOpen(false);
    },
    onError: (err) => { notify.error(err, 'Could not remove the filing record'); },
  });
  return (
    <>
      <Button variant="outline" onClick={() => { setOpen(true); }}>Undo filing record</Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Undo the filing record?"
        description={
          <>
            This removes the record that {label} was filed on {formatDate(filing.filedOn)}. It does not change anything on the GST portal. The removal is kept in the audit log.
          </>
        }
        confirmLabel="Undo filing record"
        pending={undo.isPending}
        onConfirm={() => { undo.mutate(); }}
      />
    </>
  );
}
