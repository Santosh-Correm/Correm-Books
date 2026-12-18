import { Controller, useFieldArray, useWatch, type ArrayPath, type Control, type FieldArray, type FieldValues, type Path, type UseFormRegister } from 'react-hook-form';
import { Money } from '@/components/data-display/money';
import { InlineAlert } from '@/components/feedback/states';
import { listErrorMessage } from '@/components/forms/list-error';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input, NativeSelect } from '@/components/ui/input';
import { AddIcon, DeleteIcon } from '@/constants/icons';
import { emptyComponent, errorAt, previewPay, type PayComponentValue } from './pay-model';

/**
 * Rows of earnings and deductions, each typed by the user (name + amount, and
 * on earnings whether they count toward PF wages). The totals beside them are
 * a preview of plain sums; statutory deductions are worked out by the server
 * from the organisation's own settings when the record is saved.
 */
export function PayComponentsEditor<T extends FieldValues>({
  control,
  register,
  name,
  errors,
  label,
  max = 50,
  disabled = false,
  allowEmpty = true,
  showPfWage = false,
  previewLabel,
}: {
  control: Control<T>;
  register: UseFormRegister<T>;
  /** Path of the components array, e.g. "salaryComponents" or "lines.3.components". */
  name: string;
  errors: unknown;
  /** Prefix of every control's accessible name, e.g. "Asha Patil". */
  label: string;
  max?: number;
  disabled?: boolean;
  /** Whether the last row may be removed (standing pay may be empty; a run line may not). */
  allowEmpty?: boolean;
  /** Show the "Counts toward PF wages" checkbox on earnings. */
  showPfWage?: boolean;
  /** A short note shown before the totals preview, e.g. "Before statutory deductions". */
  previewLabel?: string;
}) {
  const { fields, append, remove } = useFieldArray({ control, name: name as ArrayPath<T> });
  const rows = (useWatch({ control, name: name as Path<T> }) ?? []) as PayComponentValue[];
  const preview = previewPay(rows);
  const listError = listErrorMessage(getIn(errors, name) as { message?: unknown; root?: { message?: unknown } } | undefined);

  return (
    <div className="space-y-3">
      {fields.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border scrollbar-thin">
          <table className={showPfWage ? 'w-full min-w-[680px] border-collapse text-sm' : 'w-full min-w-[560px] border-collapse text-sm'}>
            <caption className="sr-only">{`${label}: earnings and deductions`}</caption>
            <thead className="bg-surface-muted">
              <tr className="border-b border-border text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                <th scope="col" className="w-40 px-3 py-2">Type</th>
                <th scope="col" className="px-3 py-2">Component<span className="text-danger" aria-hidden="true"> *</span></th>
                <th scope="col" className="w-40 px-3 py-2 text-right">Amount (₹)<span className="text-danger" aria-hidden="true"> *</span></th>
                {showPfWage && <th scope="col" className="w-32 px-3 py-2 text-center">Counts toward PF wages</th>}
                <th scope="col" className="w-12 px-2 py-2"><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {fields.map((f, i) => {
                const n = String(i + 1);
                const nameErr = errorAt(errors, `${name}.${String(i)}.name`);
                const amountErr = errorAt(errors, `${name}.${String(i)}.amount`);
                const errId = (k: string) => `pc-${f.id}-${k}-error`;
                return (
                  <tr key={f.id} className="border-b border-border align-top last:border-b-0">
                    <td className="px-3 py-2">
                      <NativeSelect {...register(`${name}.${String(i)}.kind` as Path<T>)} aria-label={`${label} component ${n} type`} disabled={disabled}>
                        <option value="earning">Earning</option>
                        <option value="deduction">Deduction</option>
                      </NativeSelect>
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        {...register(`${name}.${String(i)}.name` as Path<T>)}
                        aria-label={`${label} component ${n} name`}
                        aria-invalid={nameErr ? true : undefined}
                        aria-describedby={nameErr ? errId('name') : undefined}
                        placeholder={rows[i]?.kind === 'deduction' ? 'e.g. Salary advance recovery' : 'e.g. Basic'}
                        maxLength={60}
                        disabled={disabled}
                        autoComplete="off"
                      />
                      {nameErr && <p id={errId('name')} className="mt-1 text-xs font-medium text-danger">{nameErr}</p>}
                    </td>
                    <td className="px-3 py-2">
                      <Input
                        {...register(`${name}.${String(i)}.amount` as Path<T>)}
                        aria-label={`${label} component ${n} amount in rupees`}
                        aria-invalid={amountErr ? true : undefined}
                        aria-describedby={amountErr ? errId('amount') : undefined}
                        inputMode="decimal"
                        placeholder="0.00"
                        className="text-right tabular"
                        disabled={disabled}
                        autoComplete="off"
                      />
                      {amountErr && <p id={errId('amount')} className="mt-1 text-xs font-medium text-danger">{amountErr}</p>}
                    </td>
                    {showPfWage && (
                      <td className="px-3 py-2 text-center align-middle">
                        {rows[i]?.kind === 'earning' ? (
                          <Controller
                            control={control}
                            name={`${name}.${String(i)}.pfWage` as Path<T>}
                            render={({ field }) => (
                              <span className="inline-flex h-9 items-center">
                                <Checkbox
                                  aria-label={`${label} component ${n} counts toward PF wages`}
                                  checked={field.value === true}
                                  disabled={disabled}
                                  onCheckedChange={(v) => { field.onChange(v); }}
                                />
                              </span>
                            )}
                          />
                        ) : (
                          <span className="inline-flex h-9 items-center text-muted-foreground" aria-hidden="true">—</span>
                        )}
                      </td>
                    )}
                    <td className="px-2 py-2">
                      <Button variant="ghost" size="icon-sm" aria-label={`Remove ${label} component ${n}`} disabled={disabled || (!allowEmpty && fields.length === 1)} onClick={() => { remove(i); }}>
                        <DeleteIcon aria-hidden="true" />
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {listError && <InlineAlert tone="danger">{listError}</InlineAlert>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" icon={<AddIcon />} disabled={disabled || fields.length >= max} onClick={() => { append(emptyComponent('earning') as FieldArray<T, ArrayPath<T>>); }}>
            Add earning<span className="sr-only">{` for ${label}`}</span>
          </Button>
          <Button variant="secondary" size="sm" icon={<AddIcon />} disabled={disabled || fields.length >= max} onClick={() => { append(emptyComponent('deduction') as FieldArray<T, ArrayPath<T>>); }}>
            Add deduction<span className="sr-only">{` for ${label}`}</span>
          </Button>
        </div>
        <div role="group" aria-label={`${label} totals preview`} className="flex flex-wrap items-center gap-x-5 gap-y-1">
          {previewLabel && <p className="text-xs text-muted-foreground">{previewLabel}</p>}
          <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
            <div className="flex gap-1.5"><dt className="text-muted-foreground">Gross</dt><dd><Money value={preview.gross} /></dd></div>
            <div className="flex gap-1.5"><dt className="text-muted-foreground">Deductions</dt><dd><Money value={preview.deductions} /></dd></div>
            <div className="flex gap-1.5"><dt className="font-medium text-foreground">Net</dt><dd className={preview.negative ? 'font-semibold text-danger' : 'font-semibold'}><Money value={preview.net} /></dd></div>
          </dl>
        </div>
      </div>
    </div>
  );
}

function getIn(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}
