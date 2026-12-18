import { useFieldArray, useWatch, type Control, type FieldErrors, type UseFormRegister, type UseFormSetValue } from 'react-hook-form';
import { z } from 'zod';
import { asApiError } from '@/api/errors';
import { AccountSelect, ItemSelect, TaxRateSelect, useTaxRates } from '@/components/forms/entity-selects';
import { listErrorMessage } from '@/components/forms/list-error';
import { InlineAlert } from '@/components/feedback/states';
import { Money } from '@/components/data-display/money';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect } from '@/components/ui/input';
import { AddIcon, DeleteIcon } from '@/constants/icons';
import { cn } from '@/utils/cn';
import { dec, formatPercent, formatQuantity } from '@/utils/money';
import { previewDocument, type PreviewDocument, type SupplyType } from '@/utils/tax-preview';

// ---- form model ---------------------------------------------------------------------

const qty = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/;
const money4 = /^(0|[1-9]\d{0,14})(\.\d{1,4})?$/;

/** One editable line; strings throughout (never floats). Mirrors the backend's line body. */
export const lineSchema = z
  .object({
    itemId: z.string().nullable(),
    itemLabel: z.string().optional(),
    description: z.string().max(2000),
    hsnSac: z.string().regex(/^$|^[0-9]{4}([0-9]{2}){0,2}$/, 'HSN/SAC is 4, 6 or 8 digits'),
    quantity: z.string().regex(qty, 'Enter a quantity (up to 6 decimals)').refine((v) => dec(v).gt(0), 'Quantity must be more than zero'),
    unit: z.string().max(20),
    rate: z.string().regex(/^$|^(0|[1-9]\d{0,14})(\.\d{1,4})?$/, 'Enter a rate (up to 4 decimals)'),
    discountType: z.enum(['', 'percent', 'amount']),
    discountValue: z.string().regex(/^$|^(0|[1-9]\d{0,14})(\.\d{1,4})?$/, 'Enter a number'),
    taxRateId: z.string().nullable(),
    accountId: z.string().nullable(),
    accountLabel: z.string().optional(),
    /** Link to the sales / purchase order line this line was made from (kept when editing). */
    orderLineId: z.string().nullable().optional(),
  })
  .refine((l) => l.description.trim() !== '' || !!l.itemId, { error: 'Choose an item or enter a description', path: ['description'] })
  .refine((l) => l.rate !== '' || !!l.itemId, { error: 'Enter a rate', path: ['rate'] })
  .refine((l) => l.discountType === '' || money4.test(l.discountValue), { error: 'Enter the discount', path: ['discountValue'] })
  .refine((l) => l.discountType !== 'percent' || l.discountValue === '' || dec(l.discountValue).lte(100), { error: 'At most 100%', path: ['discountValue'] });

export type LineValue = z.infer<typeof lineSchema>;

export const emptyLine = (): LineValue => ({
  itemId: null,
  description: '',
  hsnSac: '',
  quantity: '1',
  unit: '',
  rate: '',
  discountType: '',
  discountValue: '',
  taxRateId: null,
  accountId: null,
});

/** The backend's line body from the form value (empty strings become null / omitted). */
export function toLineBody(l: LineValue) {
  return {
    itemId: l.itemId,
    description: l.description.trim() || null,
    hsnSac: l.hsnSac.trim() || null,
    quantity: l.quantity,
    unit: l.unit.trim() || null,
    ...(l.rate !== '' ? { rate: l.rate } : {}),
    discountType: l.discountType === '' ? null : l.discountType,
    discountValue: l.discountType === '' ? null : l.discountValue,
    taxRateId: l.taxRateId,
    accountId: l.accountId,
  };
}

/** A saved line back into the form (editing a draft). */
export function fromSavedLine(l: StoredLine): LineValue {
  return {
    itemId: l.itemId ?? null,
    description: l.description ?? '',
    hsnSac: l.hsnSac ?? '',
    quantity: formatQuantity(l.quantity),
    unit: l.unit ?? '',
    rate: dec(l.rate).toDecimalPlaces(4).toString(),
    discountType: (l.discountType ?? '') as LineValue['discountType'],
    discountValue: l.discountValue ? dec(l.discountValue).toDecimalPlaces(4).toString() : '',
    taxRateId: l.taxRateId ?? null,
    accountId: l.accountId ?? null,
    orderLineId: l.salesOrderLineId ?? l.purchaseOrderLineId ?? null,
  };
}

/** The fields every saved document line shares (invoice, bill, estimate, order, credit). */
export interface StoredLine {
  lineNumber: number;
  itemId?: string | null;
  description: string | null;
  hsnSac?: string | null;
  quantity: string;
  unit?: string | null;
  rate: string;
  discountType?: string | null;
  discountValue?: string | null;
  taxRateId?: string | null;
  taxRatePercent?: string | null;
  accountId?: string | null;
  salesOrderLineId?: string | null;
  purchaseOrderLineId?: string | null;
  discountAmount?: string;
  taxableAmount: string;
  totalAmount?: string;
}

// ---- editor -------------------------------------------------------------------------

interface FormWithLines {
  lines: LineValue[];
}

/**
 * Line items editor. Choosing an item fills its description, HSN/SAC, unit, price
 * and GST rate (all editable). The totals on the right are a preview computed
 * with the backend's own rules; the saved document's totals come from the backend.
 */
export function LinesEditor<T extends FormWithLines>({
  control,
  register,
  setValue,
  errors,
  use,
  supplyType,
  taxInclusive,
  showAccount = true,
  gstBlocked = null,
}: {
  control: Control<T>;
  register: UseFormRegister<T>;
  setValue: UseFormSetValue<T>;
  errors: FieldErrors<T>;
  use: 'sale' | 'purchase';
  supplyType: SupplyType;
  taxInclusive: boolean;
  showAccount?: boolean;
  /** Why GST cannot be charged on this document (the backend refuses GST rates then); null when it can. */
  gstBlocked?: string | null;
}) {
  // react-hook-form's generic path types cannot see that T has `lines`; narrow once here.
  const c = control as unknown as Control<FormWithLines>;
  const reg = register as unknown as UseFormRegister<FormWithLines>;
  const set = setValue as unknown as UseFormSetValue<FormWithLines>;
  const lineErrors = (errors as FieldErrors<FormWithLines>).lines;
  const { fields, append, remove } = useFieldArray({ control: c, name: 'lines' });
  const lines = useWatch({ control: c, name: 'lines' });
  const rates = useTaxRates();
  const percentOf = (id: string | null) => (id ? (rates.data?.find((r) => r.id === id)?.ratePercent ?? null) : null);
  const preview = previewDocument(
    lines.map((l) => ({
      quantity: l.quantity,
      rate: l.rate,
      discount: l.discountType ? { type: l.discountType, value: l.discountValue || '0' } : null,
      taxRatePercent: gstBlocked ? null : percentOf(l.taxRateId),
    })),
    { supplyType, taxInclusive },
  );

  return (
    <div className="space-y-4">
      {gstBlocked && <p className="rounded-md bg-surface-muted px-3 py-2 text-sm text-foreground-secondary">No GST on this document: {gstBlocked}</p>}
      {!gstBlocked && rates.error && (
        <p className="rounded-md bg-warning-soft px-3 py-2 text-sm text-foreground">
          GST rates could not be loaded{asApiError(rates.error).status === 403 ? ' (your role has no access to GST settings)' : ''}. Rates that come from items are still saved and
          CORREM BOOKS calculates their tax; the preview below leaves that GST out.
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border border-border bg-surface scrollbar-thin">
        <table className="w-full min-w-[980px] border-collapse text-sm">
          <caption className="sr-only">Line items</caption>
          <thead className="bg-surface-muted">
            <tr className="border-b border-border text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              <th scope="col" className="w-8 px-3 py-2.5">#</th>
              <th scope="col" className="min-w-64 px-3 py-2.5">Item and description</th>
              <th scope="col" className="w-28 px-3 py-2.5">Qty</th>
              <th scope="col" className="w-32 px-3 py-2.5">Rate (₹)</th>
              <th scope="col" className="w-44 px-3 py-2.5">Discount</th>
              <th scope="col" className="w-44 px-3 py-2.5">GST</th>
              <th scope="col" className="w-32 px-3 py-2.5 text-right">Amount</th>
              <th scope="col" className="w-10 px-2 py-2.5"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f, i) => {
              const e = lineErrors?.[i];
              const line = lines[i];
              const p = preview.lines[i];
              const n = String(i + 1);
              return (
                <tr key={f.id} className="border-b border-border align-top last:border-b-0">
                  <td className="px-3 pt-4 text-muted-foreground tabular">{n}</td>
                  <td className="space-y-2 px-3 py-2.5">
                    <ItemSelect
                      use={use}
                      aria-label={`Line ${n} item`}
                      value={line?.itemId ?? null}
                      selectedLabel={line?.itemLabel}
                      onChange={(v, o) => {
                        set(`lines.${i}.itemId`, v, { shouldDirty: true });
                        set(`lines.${i}.itemLabel`, o?.label ?? undefined);
                      }}
                      onItem={(item) => {
                        if (!item) return;
                        set(`lines.${i}.description`, item.description ?? item.name, { shouldDirty: true });
                        set(`lines.${i}.hsnSac`, item.hsnSac ?? '');
                        set(`lines.${i}.unit`, item.unit ?? '');
                        const price = use === 'sale' ? item.sellingPrice : item.purchasePrice;
                        if (price) set(`lines.${i}.rate`, dec(price).toDecimalPlaces(4).toString(), { shouldValidate: true });
                        if (!gstBlocked) set(`lines.${i}.taxRateId`, item.taxRateId ?? null);
                      }}
                    />
                    <textarea
                      {...reg(`lines.${i}.description`)}
                      rows={2}
                      aria-label={`Line ${n} description`}
                      aria-invalid={e?.description ? true : undefined}
                      placeholder="Description"
                      className="w-full rounded-md border border-input bg-surface px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground aria-invalid:border-danger"
                    />
                    <div className="flex gap-2">
                      <Input {...reg(`lines.${i}.hsnSac`)} aria-label={`Line ${n} HSN or SAC code`} aria-invalid={e?.hsnSac ? true : undefined} placeholder="HSN/SAC" className="h-8 w-32" inputMode="numeric" />
                      <Input {...reg(`lines.${i}.unit`)} aria-label={`Line ${n} unit`} placeholder="Unit" className="h-8 w-24" />
                    </div>
                    {showAccount && (
                      <AccountSelect
                        aria-label={`Line ${n} account`}
                        types={use === 'sale' ? ['income'] : ['expense', 'asset']}
                        value={line?.accountId ?? null}
                        selectedLabel={line?.accountLabel}
                        clearable
                        placeholder="Account (default from item)"
                        onChange={(v, o) => {
                          set(`lines.${i}.accountId`, v, { shouldDirty: true });
                          set(`lines.${i}.accountLabel`, o?.label ?? undefined);
                        }}
                      />
                    )}
                    {(e?.description ?? e?.hsnSac) && <p className="text-xs font-medium text-danger">{e.description?.message ?? e.hsnSac?.message}</p>}
                  </td>
                  <td className="px-3 py-2.5">
                    <Input {...reg(`lines.${i}.quantity`)} aria-label={`Line ${n} quantity`} aria-invalid={e?.quantity ? true : undefined} inputMode="decimal" className="text-right tabular" />
                    {e?.quantity && <p className="mt-1 text-xs font-medium text-danger">{e.quantity.message}</p>}
                  </td>
                  <td className="px-3 py-2.5">
                    <Input {...reg(`lines.${i}.rate`)} aria-label={`Line ${n} rate`} aria-invalid={e?.rate ? true : undefined} inputMode="decimal" placeholder="0.00" className="text-right tabular" />
                    {e?.rate && <p className="mt-1 text-xs font-medium text-danger">{e.rate.message}</p>}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex gap-1.5">
                      <NativeSelect {...reg(`lines.${i}.discountType`)} aria-label={`Line ${n} discount type`} className="w-20 px-2 pr-7">
                        <option value="">None</option>
                        <option value="percent">%</option>
                        <option value="amount">₹</option>
                      </NativeSelect>
                      <Input
                        {...reg(`lines.${i}.discountValue`)}
                        aria-label={`Line ${n} discount`}
                        aria-invalid={e?.discountValue ? true : undefined}
                        disabled={!line?.discountType}
                        inputMode="decimal"
                        className="text-right tabular"
                      />
                    </div>
                    {e?.discountValue && <p className="mt-1 text-xs font-medium text-danger">{e.discountValue.message}</p>}
                  </td>
                  <td className="px-3 py-2.5">
                    <TaxRateSelect aria-label={`Line ${n} GST rate`} disabled={!!gstBlocked} value={gstBlocked ? null : (line?.taxRateId ?? null)} onChange={(id) => { set(`lines.${i}.taxRateId`, id, { shouldDirty: true }); }} />
                  </td>
                  <td className="px-3 pt-4 text-right">
                    {p?.problem ? <span className="text-xs text-muted-foreground">—</span> : <Money value={p?.taxable} />}
                  </td>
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
        <Button variant="secondary" icon={<AddIcon />} onClick={() => { append(emptyLine()); }}>
          Add line
        </Button>
        <TotalsPreview preview={preview} supplyType={supplyType} taxInclusive={taxInclusive} />
      </div>
    </div>
  );
}

function Row({ label, value, strong, muted }: { label: string; value: string; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cn('flex justify-between gap-6 py-1', strong && 'border-t border-border pt-2 text-base font-semibold text-foreground', muted && 'text-muted-foreground')}>
      <dt>{label}</dt>
      <dd>
        <Money value={value} />
      </dd>
    </div>
  );
}

/** Live totals while editing, clearly marked as a preview. */
export function TotalsPreview({ preview, supplyType, taxInclusive }: { preview: PreviewDocument; supplyType: SupplyType; taxInclusive: boolean }) {
  return (
    <section aria-label="Totals preview" aria-live="polite" className="w-full rounded-lg border border-border bg-surface p-4 text-sm lg:w-96">
      <p className="mb-2 flex items-center justify-between text-xs font-medium tracking-wide text-muted-foreground uppercase">
        Totals preview
        <span className="normal-case">{supplyType === 'intra_state' ? 'Intra-state (CGST + SGST)' : 'Inter-state (IGST)'}</span>
      </p>
      <dl className="text-foreground-secondary">
        <Row label="Sub total" value={preview.subTotal} />
        {dec(preview.discountTotal).gt(0) && <Row label="Discount" value={`-${preview.discountTotal}`} />}
        <Row label="Taxable value" value={preview.taxableTotal} />
        {supplyType === 'intra_state' ? (
          <>
            <Row label="CGST" value={preview.cgstTotal} />
            <Row label="SGST" value={preview.sgstTotal} />
          </>
        ) : (
          <Row label="IGST" value={preview.igstTotal} />
        )}
        <Row label="Total" value={preview.total} strong />
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        {taxInclusive ? 'Rates include GST. ' : ''}
        {preview.complete ? 'Final totals are calculated by CORREM BOOKS when you save.' : 'Complete every line to see its amount.'}
      </p>
    </section>
  );
}

// ---- read-only view -----------------------------------------------------------------

/** Saved lines with the backend's amounts. */
export function LinesTable({ lines, caption = 'Line items' }: { lines: StoredLine[]; caption?: string }) {
  return (
    <div className="overflow-x-auto scrollbar-thin">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-surface-muted">
          <tr className="border-b border-border text-left text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            <th scope="col" className="w-8 px-4 py-2.5">#</th>
            <th scope="col" className="px-4 py-2.5">Item and description</th>
            <th scope="col" className="px-4 py-2.5 text-right">Qty</th>
            <th scope="col" className="px-4 py-2.5 text-right">Rate</th>
            <th scope="col" className="px-4 py-2.5 text-right">Discount</th>
            <th scope="col" className="px-4 py-2.5 text-right">GST</th>
            <th scope="col" className="px-4 py-2.5 text-right">Amount</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.lineNumber} className="border-b border-border last:border-b-0">
              <td className="px-4 py-3 align-top text-muted-foreground tabular">{l.lineNumber}</td>
              <td className="px-4 py-3 align-top">
                <p className="whitespace-pre-line text-foreground">{l.description ?? '—'}</p>
                {l.hsnSac && <p className="text-xs text-muted-foreground">HSN/SAC {l.hsnSac}</p>}
              </td>
              <td className="px-4 py-3 text-right align-top tabular">
                {formatQuantity(l.quantity)} {l.unit ?? ''}
              </td>
              <td className="px-4 py-3 text-right align-top">
                <Money value={l.rate} />
              </td>
              <td className="px-4 py-3 text-right align-top">
                {l.discountType ? (l.discountType === 'percent' ? formatPercent(l.discountValue) : <Money value={l.discountValue} />) : <span className="text-muted-foreground">—</span>}
              </td>
              <td className="px-4 py-3 text-right align-top tabular">{l.taxRatePercent ? formatPercent(l.taxRatePercent) : <span className="text-muted-foreground">No GST</span>}</td>
              <td className="px-4 py-3 text-right align-top">
                <Money value={l.taxableAmount} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface SavedTotals {
  subTotal: string;
  discountTotal: string;
  taxableTotal: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  roundOff?: string;
  total: string;
}

/** The backend's totals with the GST breakdown, plus optional settlement rows (paid, credits, balance). */
export function DocumentTotals({ totals, extra }: { totals: SavedTotals; extra?: { label: string; value: string; strong?: boolean }[] }) {
  const intra = dec(totals.cgstTotal).gt(0) || dec(totals.sgstTotal).gt(0);
  const inter = dec(totals.igstTotal).gt(0);
  return (
    <dl className="ml-auto w-full max-w-sm text-sm text-foreground-secondary">
      <Row label="Sub total" value={totals.subTotal} />
      {dec(totals.discountTotal).gt(0) && <Row label="Discount" value={`-${totals.discountTotal}`} />}
      <Row label="Taxable value" value={totals.taxableTotal} />
      {intra && <Row label="CGST" value={totals.cgstTotal} />}
      {intra && <Row label="SGST" value={totals.sgstTotal} />}
      {inter && <Row label="IGST" value={totals.igstTotal} />}
      {!intra && !inter && <Row label="GST" value="0.00" muted />}
      {totals.roundOff && !dec(totals.roundOff).isZero() && <Row label="Round off" value={totals.roundOff} />}
      <Row label="Total" value={totals.total} strong />
      {extra?.map((e) => <Row key={e.label} label={e.label} value={e.value} strong={e.strong} />)}
    </dl>
  );
}
