import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { asApiError } from '@/api/errors';
import { Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { todayIso } from '@/utils/dates';
import { billingMethodLabel, invoicePath, projectApi, projectKeys, timeKeys, type Project, type ProjectBillingSummary, type ProjectInvoiceBody } from '../api';
import { cleanNumber } from '../lib/project-form';
import { decimalHours, formatMinutes } from '../lib/duration';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

type LineLayout = NonNullable<ProjectInvoiceBody['lineLayout']>;
type TimeMethod = Exclude<Project['billingMethod'], 'fixed_cost'>;

/** "Show time on the invoice as": the backend allows only layouts where each line has one rate. */
const LAYOUT_OPTIONS: Record<TimeMethod, { value: LineLayout; label: string }[]> = {
  project_hours: [
    { value: 'task', label: 'One line per task' },
    { value: 'project', label: 'One line for the project' },
    { value: 'staff', label: 'One line per staff member' },
    { value: 'entry', label: 'One line per time entry' },
  ],
  task_hours: [
    { value: 'task', label: 'One line per task' },
    { value: 'entry', label: 'One line per time entry' },
  ],
  staff_hours: [
    { value: 'staff', label: 'One line per staff member' },
    { value: 'entry', label: 'One line per time entry' },
  ],
};

const RATE_NOTE: Record<TimeMethod, string> = {
  project_hours: 'Every line is at the project’s hourly rate.',
  task_hours: 'Each line is at its task’s rate.',
  staff_hours: 'Each line is at its staff member’s rate.',
};
const AMOUNT = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;

/**
 * Create invoice from a project: one DRAFT invoice in Sales. Time-based projects
 * bill unbilled billable time in a period (hours × rates); fixed-cost projects
 * bill an amount of the price. The draft is reviewed and approved in Sales.
 */
export function InvoiceProjectDialog({ open, onOpenChange, project, summary }: { open: boolean; onOpenChange: (o: boolean) => void; project: Project; summary: ProjectBillingSummary | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && <InvoiceForm project={project} summary={summary} onClose={() => { onOpenChange(false); }} />}
    </Dialog>
  );
}

function InvoiceForm({ project, summary, onClose }: { project: Project; summary: ProjectBillingSummary | undefined; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const method = project.billingMethod === 'fixed_cost' ? null : project.billingMethod;
  const fixed = method === null;
  const layouts = method ? LAYOUT_OPTIONS[method] : [];
  const today = todayIso();
  const [lineLayout, setLineLayout] = useState<LineLayout | ''>(layouts[0]?.value ?? '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(today);
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [amount, setAmount] = useState(summary?.remainingFixedAmount ?? '');
  const [errors, setErrors] = useState<{ from?: string; to?: string; invoiceDate?: string; amount?: string; lineLayout?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (body: ProjectInvoiceBody) => projectApi.invoice(project.id, body),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: projectKeys.all });
      void qc.invalidateQueries({ queryKey: timeKeys.all });
      void qc.invalidateQueries({ queryKey: ['invoices'] });
      notify.success(
        `Draft invoice ${r.invoice.invoiceNumber} created`,
        `It is a draft: review it, then approve it in Sales to post it and send it to the customer.${r.kind === 'time' ? ` ${formatMinutes(r.minutesBilled)} hours (${String(r.entriesBilled)} time ${r.entriesBilled === 1 ? 'entry' : 'entries'}) are now billed.` : ''}`,
      );
      onClose();
      void navigate(invoicePath(r.invoice.id));
    },
    onError: (err) => {
      const e = asApiError(err);
      if (e.rule === 'amount_above_remaining' || e.rule === 'fully_invoiced') setErrors({ amount: e.message });
      else if (e.rule === 'line_layout_not_allowed') setErrors({ lineLayout: e.message });
      else if (e.fieldIssues.length > 0) {
        const next: typeof errors = {};
        for (const i of e.fieldIssues) {
          const f = i.path?.split('.').pop();
          if (f === 'from' || f === 'to' || f === 'invoiceDate' || f === 'amount') next[f] = i.message;
        }
        setErrors(next);
        if (Object.keys(next).length === 0) setFailure(e.message);
      } else setFailure(e.message);
    },
  });

  const submit = () => {
    const next: typeof errors = {};
    if (!DATE.test(invoiceDate)) next.invoiceDate = 'Enter the invoice date';
    const body: ProjectInvoiceBody = { invoiceDate };
    if (fixed) {
      const a = cleanNumber(amount);
      if (!a || !AMOUNT.test(a) || !/[1-9]/.test(a)) next.amount = 'Enter an amount more than zero with up to 2 decimals';
      else body.amount = a;
    } else {
      if (from && !DATE.test(from)) next.from = 'Enter a valid date';
      if (to && !DATE.test(to)) next.to = 'Enter a valid date';
      if (from && to && from > to) next.to = 'The end of the period cannot be before its start';
      if (from) body.from = from;
      if (to) body.to = to;
      if (lineLayout) body.lineLayout = lineLayout;
    }
    setErrors(next);
    setFailure(null);
    if (Object.keys(next).length === 0) create.mutate(body);
  };

  const unbilled = summary?.unbilledMinutes ?? 0;
  return (
    <DialogContent
      title={`Create invoice for ${project.projectName}`}
      description={`${billingMethodLabel(project.billingMethod)} · ${project.customer.displayName}. A draft invoice is created in Sales; nothing is posted until it is approved there.`}
      footer={
        <>
          <Button variant="secondary" disabled={create.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={create.isPending} onClick={submit}>
            Create draft invoice
          </Button>
        </>
      }
    >
      <form noValidate className="space-y-4" onSubmit={(ev) => { ev.preventDefault(); submit(); }}>
        {failure && <InlineAlert tone="danger" title="No invoice was created">{failure}</InlineAlert>}
        {summary && (
          <div className="rounded-md border border-border bg-surface-muted px-4 py-3 text-sm">
            {fixed ? (
              <p>
                Price <Money value={summary.fixedCostAmount} /> · invoiced <Money value={summary.invoicedAmount} /> · left to invoice{' '}
                <Money value={summary.remainingFixedAmount} className="font-semibold" />
              </p>
            ) : (
              <p>
                Unbilled billable time: <span className="font-semibold tabular-nums">{formatMinutes(unbilled)}</span> ({decimalHours(unbilled)} hours), about{' '}
                <Money value={summary.unbilledValue} className="font-semibold" /> before tax
                {!summary.unbilledValueComplete && ' — some of it has no rate yet'}.
              </p>
            )}
          </div>
        )}
        {fixed ? (
          <FormField label="Amount to invoice" required error={errors.amount} hint="Before tax. Defaults to what is left of the price; invoice a part for milestone billing.">
            {(f) => <Input {...f} value={amount} inputMode="decimal" autoComplete="off" onChange={(e) => { setAmount(e.target.value); setErrors((x) => ({ ...x, amount: undefined })); }} />}
          </FormField>
        ) : (
          <fieldset>
            <legend className="mb-2 text-[13px] font-medium text-foreground-secondary">Bill unbilled time logged in</legend>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField label="From" error={errors.from} hint="Empty: from the first unbilled entry.">
                {(f) => <Input {...f} type="date" value={from} max={to || undefined} onChange={(e) => { setFrom(e.target.value); setErrors((x) => ({ ...x, from: undefined })); }} />}
              </FormField>
              <FormField label="To" error={errors.to}>
                {(f) => <Input {...f} type="date" value={to} min={from || undefined} onChange={(e) => { setTo(e.target.value); setErrors((x) => ({ ...x, to: undefined })); }} />}
              </FormField>
            </div>
          </fieldset>
        )}
        <FormField label="Invoice date" required error={errors.invoiceDate}>
          {(f) => <Input {...f} type="date" value={invoiceDate} onChange={(e) => { setInvoiceDate(e.target.value); setErrors((x) => ({ ...x, invoiceDate: undefined })); }} />}
        </FormField>
        {method && (
          <FormField label="Show time on the invoice as" error={errors.lineLayout} hint={`${RATE_NOTE[method]} Hours are the logged minutes ÷ 60, to 2 decimals. Voiding or deleting the invoice makes the time unbilled again.`}>
            {(f) => (
              <NativeSelect {...f} value={lineLayout} onChange={(e) => { setLineLayout(e.target.value as LineLayout); setErrors((x) => ({ ...x, lineLayout: undefined })); }}>
                {layouts.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
        )}
      </form>
    </DialogContent>
  );
}
