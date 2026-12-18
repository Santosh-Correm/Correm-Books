import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { asApiError } from '@/api/errors';
import { InlineAlert } from '@/components/feedback/states';
import { notify } from '@/components/feedback/toast';
import { FormField } from '@/components/forms/form-field';
import { applyServerErrors } from '@/components/forms/server-errors';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input, NativeSelect } from '@/components/ui/input';
import { dec, formatPercent } from '@/utils/money';
import { gstApi, keys, kindLabel, RATE_PATTERN, TAX_KINDS, type TaxKind, type TaxRate } from '../api';

const schema = z
  .object({
    name: z.string().trim().min(1, 'Enter a name').max(100, 'At most 100 characters'),
    kind: z.enum(['gst', 'exempt', 'nil_rated', 'non_gst', 'zero_rated']),
    ratePercent: z.string().trim(),
  })
  .superRefine((v, ctx) => {
    if (v.kind === 'gst' && !RATE_PATTERN.test(v.ratePercent)) ctx.addIssue({ code: 'custom', path: ['ratePercent'], message: 'Enter a rate from 0 to 100, up to 4 decimals' });
  });
type Values = z.infer<typeof schema>;

/** Add a tax rate, or rename / correct an existing one (the backend refuses to change the percentage of a rate already used on documents). */
export function TaxRateDialog({ open, onOpenChange, rate }: { open: boolean; onOpenChange: (o: boolean) => void; rate?: TaxRate | undefined }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open && (
        <DialogContent title={rate ? `Edit ${rate.name}` : 'New tax rate'} description={rate ? 'Renaming does not change documents already issued.' : 'Add a GST rate or a non-taxable category.'}>
          <TaxRateForm rate={rate} onDone={() => { onOpenChange(false); }} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function TaxRateForm({ rate, onDone }: { rate: TaxRate | undefined; onDone: () => void }) {
  const qc = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const { register, handleSubmit, control, setError, formState: { errors } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { name: rate?.name ?? '', kind: (rate?.kind as TaxKind | undefined) ?? 'gst', ratePercent: rate ? dec(rate.ratePercent).toString() : '' },
    mode: 'onTouched',
  });
  const kind = useWatch({ control, name: 'kind' });
  const save = useMutation({
    mutationFn: (v: Values) => {
      if (rate) {
        const rateChanged = rate.kind === 'gst' && !dec(v.ratePercent).equals(dec(rate.ratePercent));
        return gstApi.updateTaxRate(rate.id, { name: v.name.trim(), ...(rateChanged ? { ratePercent: v.ratePercent } : {}) });
      }
      return gstApi.createTaxRate({ name: v.name.trim(), kind: v.kind, ratePercent: v.kind === 'gst' ? v.ratePercent : '0' });
    },
    onSuccess: (t) => {
      void qc.invalidateQueries({ queryKey: keys.taxRates });
      notify.success(rate ? 'Tax rate updated' : 'Tax rate created', `${t.name} · ${formatPercent(t.ratePercent)}`);
      onDone();
    },
    onError: (err) => {
      const e = asApiError(err);
      const attached = applyServerErrors(err, setError);
      if (attached === 0) setFormError(e.message);
      else setFormError('Some details need attention. They are marked below.');
    },
  });

  return (
    <form noValidate className="space-y-4" onSubmit={(e) => void handleSubmit((v) => { setFormError(null); save.mutate(v); })(e)}>
      {formError && <InlineAlert tone="danger" title="Not saved">{formError}</InlineAlert>}
      <FormField label="Name" required error={errors.name?.message} hint="Shown on documents and in the rate picker, e.g. “GST 18%”.">
        {(f) => <Input {...f} {...register('name')} maxLength={100} autoComplete="off" />}
      </FormField>
      {rate ? (
        <FormField label="Kind" hint="The kind of a saved rate cannot change.">
          {(f) => <Input {...f} value={kindLabel(rate.kind)} readOnly />}
        </FormField>
      ) : (
        <FormField label="Kind" required error={errors.kind?.message} hint={TAX_KINDS.find((k) => k.value === kind)?.hint}>
          {(f) => (
            <NativeSelect {...f} {...register('kind')}>
              {TAX_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </NativeSelect>
          )}
        </FormField>
      )}
      {kind === 'gst' ? (
        <FormField
          label="Rate (%)"
          required
          error={errors.ratePercent?.message}
          hint={rate ? 'Only a rate not yet used on any document can be corrected; otherwise create a new rate.' : 'The total GST rate, e.g. 18 (charged as 9% CGST + 9% SGST, or 18% IGST).'}
        >
          {(f) => <Input {...f} {...register('ratePercent')} inputMode="decimal" className="w-32 text-right tabular" autoComplete="off" />}
        </FormField>
      ) : (
        <FormField label="Rate (%)" hint="Only GST rates carry a percentage.">
          {(f) => <Input {...f} value="0" readOnly className="w-32 text-right tabular" />}
        </FormField>
      )}
      <div className="flex justify-end gap-2 border-t border-border pt-4">
        <Button variant="secondary" onClick={onDone} disabled={save.isPending}>Cancel</Button>
        <Button type="submit" loading={save.isPending}>{rate ? 'Save changes' : 'Save tax rate'}</Button>
      </div>
    </form>
  );
}
