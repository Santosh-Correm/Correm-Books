import { Controller, useFieldArray, useWatch, type Control, type FieldErrors, type UseFormRegister, type UseFormSetValue } from 'react-hook-form';
import { TotalsPreview } from '@/components/common/document-lines';
import { Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { TaxRateSelect } from '@/components/forms/entity-selects';
import { listErrorMessage } from '@/components/forms/list-error';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { AddIcon, DeleteIcon } from '@/constants/icons';
import { previewDocument, type SupplyType } from '@/utils/tax-preview';
import { ExpenseAccountSelect } from './account-selects';
import { cleanAmount, emptyExpenseLine, type ExpenseFormValues } from './expense-form-model';

/**
 * Expense lines: category (expense or asset account), description, HSN/SAC,
 * GST rate and amount. The amounts beside them are a PREVIEW computed with the
 * backend's own GST rules; the saved expense's figures come from the backend.
 */
export function ExpenseLinesEditor({
  control,
  register,
  setValue,
  errors,
  supplyType,
  taxInclusive,
  percentOf,
  accountsDisabled,
}: {
  control: Control<ExpenseFormValues>;
  register: UseFormRegister<ExpenseFormValues>;
  setValue: UseFormSetValue<ExpenseFormValues>;
  errors: FieldErrors<ExpenseFormValues>;
  supplyType: SupplyType;
  taxInclusive: boolean;
  percentOf: (taxRateId: string | null) => string | null;
  accountsDisabled: boolean;
}) {
  const { fields, append, remove } = useFieldArray({ control, name: 'lines' });
  const lines = useWatch({ control, name: 'lines' });
  const preview = previewDocument(
    lines.map((l) => ({ quantity: '1', rate: cleanAmount(l.amount), taxRatePercent: percentOf(l.taxRateId) })),
    { supplyType, taxInclusive },
  );
  const lineErrors = errors.lines;

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface scrollbar-thin">
        <table className="w-full min-w-[920px] border-collapse text-sm">
          <caption className="sr-only">Expense lines</caption>
          <thead className="bg-surface-muted">
            <tr className="border-b border-border text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <th scope="col" className="w-8 px-3 py-2.5">#</th>
              <th scope="col" className="min-w-56 px-3 py-2.5">Category<span className="text-danger" aria-hidden="true"> *</span></th>
              <th scope="col" className="min-w-56 px-3 py-2.5">Description</th>
              <th scope="col" className="w-32 px-3 py-2.5">HSN / SAC</th>
              <th scope="col" className="w-44 px-3 py-2.5">GST</th>
              <th scope="col" className="w-36 px-3 py-2.5 text-right">Amount (₹)<span className="text-danger" aria-hidden="true"> *</span></th>
              <th scope="col" className="w-32 px-3 py-2.5 text-right">Total preview</th>
              <th scope="col" className="w-10 px-2 py-2.5"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f, i) => {
              const e = lineErrors?.[i];
              const line = lines[i];
              const p = preview.lines[i];
              const n = String(i + 1);
              const errId = (k: string) => `expense-line-${f.id}-${k}-error`;
              return (
                <tr key={f.id} className="border-b border-border align-top last:border-b-0">
                  <td className="px-3 pt-4 text-muted-foreground tabular">{n}</td>
                  <td className="px-3 py-2.5">
                    <Controller
                      control={control}
                      name={`lines.${i}.accountId`}
                      render={({ field }) => (
                        <ExpenseAccountSelect
                          aria-label={`Line ${n} category`}
                          aria-required
                          aria-invalid={e?.accountId ? true : undefined}
                          aria-describedby={e?.accountId ? errId('account') : undefined}
                          disabled={accountsDisabled}
                          value={field.value}
                          selectedLabel={line?.accountLabel}
                          onChange={(v, o) => {
                            field.onChange(v);
                            setValue(`lines.${i}.accountLabel`, o?.label);
                          }}
                        />
                      )}
                    />
                    {e?.accountId && <p id={errId('account')} className="mt-1 text-xs font-medium text-danger">{e.accountId.message}</p>}
                  </td>
                  <td className="px-3 py-2.5">
                    <Input
                      {...register(`lines.${i}.description`)}
                      aria-label={`Line ${n} description`}
                      aria-invalid={e?.description ? true : undefined}
                      aria-describedby={e?.description ? errId('description') : undefined}
                      placeholder="Defaults to the category name"
                      maxLength={500}
                    />
                    {e?.description && <p id={errId('description')} className="mt-1 text-xs font-medium text-danger">{e.description.message}</p>}
                  </td>
                  <td className="px-3 py-2.5">
                    <Input
                      {...register(`lines.${i}.hsnSac`)}
                      aria-label={`Line ${n} HSN or SAC code`}
                      aria-invalid={e?.hsnSac ? true : undefined}
                      aria-describedby={e?.hsnSac ? errId('hsn') : undefined}
                      inputMode="numeric"
                      maxLength={8}
                      className="font-mono"
                    />
                    {e?.hsnSac && <p id={errId('hsn')} className="mt-1 text-xs font-medium text-danger">{e.hsnSac.message}</p>}
                  </td>
                  <td className="px-3 py-2.5">
                    <Controller
                      control={control}
                      name={`lines.${i}.taxRateId`}
                      render={({ field }) => <TaxRateSelect aria-label={`Line ${n} GST rate`} value={field.value} onChange={(v) => { field.onChange(v); }} />}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <Input
                      {...register(`lines.${i}.amount`)}
                      aria-label={`Line ${n} amount in rupees`}
                      aria-required
                      aria-invalid={e?.amount ? true : undefined}
                      aria-describedby={e?.amount ? errId('amount') : undefined}
                      inputMode="decimal"
                      placeholder="0.00"
                      className="text-right tabular"
                    />
                    {e?.amount && <p id={errId('amount')} className="mt-1 text-xs font-medium text-danger">{e.amount.message}</p>}
                  </td>
                  <td className="px-3 pt-4 text-right">{p?.problem ? <span className="text-xs text-muted-foreground">—</span> : <Money value={p?.total} />}</td>
                  <td className="px-2 pt-3">
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove line ${n}`} disabled={fields.length === 1} onClick={() => { remove(i); }}>
                      <DeleteIcon aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {listErrorMessage(lineErrors) && <InlineAlert tone="danger">{listErrorMessage(lineErrors)}</InlineAlert>}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <Button variant="secondary" icon={<AddIcon />} disabled={fields.length >= 50} onClick={() => { append(emptyExpenseLine()); }}>
          Add line
        </Button>
        <TotalsPreview preview={preview} supplyType={supplyType} taxInclusive={taxInclusive} />
      </div>
    </div>
  );
}
