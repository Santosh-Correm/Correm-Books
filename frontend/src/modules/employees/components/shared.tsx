import { useState, type ReactNode } from 'react';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { asApiError } from '@/api/errors';
import { InlineAlert } from '@/components/feedback/states';
import { FormField } from '@/components/forms/form-field';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/input';
import { MANUAL_PAYROLL_NOTICE, STATUTORY_NOTICE } from '../api';

/** Shown wherever payroll figures are entered or shown. */
export function ManualPayrollNotice({ className }: { className?: string }) {
  return (
    <InlineAlert tone="warning" title="Your figures, your rates" className={className}>
      {MANUAL_PAYROLL_NOTICE}
    </InlineAlert>
  );
}

/** Shown beside every figure calculated from the statutory settings. */
export function StatutoryNotice({ className, children }: { className?: string; children?: ReactNode }) {
  return (
    <InlineAlert tone="warning" title="Not verified as compliant" className={className}>
      <p>{STATUTORY_NOTICE}</p>
      {children}
    </InlineAlert>
  );
}

/**
 * Puts a business-rule error that names its field (details.field, e.g.
 * "deductionsAccountId" or "lines.2.employeeId") on that form field.
 * `map` renames the first segment; `fallback` rewrites whole paths.
 */
export function applyRuleField<T extends FieldValues>(err: unknown, setError: UseFormSetError<T>, map: Record<string, string> = {}, rewrite?: (path: string) => string): boolean {
  const e = asApiError(err);
  const d = e.details as { field?: unknown } | null | undefined;
  if (!e.rule || !d || typeof d.field !== 'string' || d.field === '') return false;
  const parts = d.field.split('.');
  const first = parts[0] ?? '';
  parts[0] = map[first] ?? first;
  const path = rewrite ? rewrite(parts.join('.')) : parts.join('.');
  setError(path as Path<T>, { type: 'server', message: e.message });
  return true;
}

/** Confirmation that needs a reason (void): 3–500 characters, as the backend requires. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  pending: boolean;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | undefined>();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(o) => { if (!o) { setReason(''); setError(undefined); } onOpenChange(o); }}
      title={title}
      description={description}
      confirmLabel={confirmLabel}
      pending={pending}
      onConfirm={() => {
        const r = reason.trim();
        if (r.length < 3) { setError('Enter a reason of at least 3 characters'); return; }
        if (r.length > 500) { setError('At most 500 characters'); return; }
        setError(undefined);
        onConfirm(r);
      }}
    >
      <FormField label="Reason" required error={error} hint="Kept in the payroll run's history.">
        {(f) => <Textarea {...f} value={reason} onChange={(e) => { setReason(e.target.value); if (error) setError(undefined); }} rows={3} maxLength={500} />}
      </FormField>
    </ConfirmDialog>
  );
}

/**
 * Print rules for statements: the app chrome is hidden, the statement fills
 * the page. (The sidebar has no print-hidden class, as on report pages.)
 */
const PRINT_CSS = `@media print {
  aside[aria-label="Sidebar"], header, .print-hidden { display: none !important; }
  main#main { width: 100% !important; }
  main#main > div { max-width: none !important; padding: 0 !important; }
  .print-sheet { border: none !important; box-shadow: none !important; }
}`;

export function StatementPrintStyles() {
  return <style>{PRINT_CSS}</style>;
}
