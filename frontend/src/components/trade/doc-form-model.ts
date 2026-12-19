import { z } from 'zod';
import { emptyLine, fromSavedLine, lineSchema, toLineBody, type LineValue } from '@/components/common/document-lines';
import { todayIso } from '@/utils/dates';
import type { DocFull } from './types';

/** Header + lines of any sales / purchase document, as strings (never floats). */
export const docFormSchema = z
  .object({
    partyId: z.string().min(1, 'Choose a party'),
    partyLabel: z.string().optional(),
    number: z.string().trim().max(50, 'At most 50 characters'),
    numberRequired: z.boolean(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date'),
    secondDate: z.string(),
    secondDateRequired: z.boolean(),
    paymentTermDays: z.string().regex(/^$|^\d{1,4}$/, 'Enter days'),
    reference: z.string().trim().max(100, 'At most 100 characters'),
    state: z.string(),
    taxInclusive: z.boolean(),
    reverseCharge: z.boolean(),
    reason: z.string().trim().max(500, 'At most 500 characters'),
    linkedDocId: z.string(),
    linkedDocLabel: z.string().optional(),
    /** Sub-type chosen from a list (challan type); only documents whose config has `fields.docType` use it. */
    docType: z.string().optional(),
    /** Warehouse of documents that move stock (config `fields.warehouse`); empty = the primary warehouse. */
    warehouseId: z.string().optional(),
    notes: z.string().trim().max(5000, 'At most 5000 characters'),
    terms: z.string().trim().max(5000, 'At most 5000 characters'),
    lines: z.array(lineSchema).min(1, 'Add at least one line').max(200, 'At most 200 lines'),
  })
  .superRefine((v, ctx) => {
    if (v.numberRequired && !v.number) ctx.addIssue({ code: 'custom', path: ['number'], message: 'Enter the number' });
    if (v.secondDateRequired && !v.secondDate) ctx.addIssue({ code: 'custom', path: ['secondDate'], message: 'Enter the date' });
    if (v.secondDate && v.secondDate < v.date) ctx.addIssue({ code: 'custom', path: ['secondDate'], message: 'Cannot be before the document date' });
  });

export type DocFormValues = z.infer<typeof docFormSchema>;

export function emptyDocForm(opts: { numberRequired: boolean; secondDateRequired: boolean; partyId?: string }): DocFormValues {
  return {
    partyId: opts.partyId ?? '',
    number: '',
    numberRequired: opts.numberRequired,
    date: todayIso(),
    secondDate: '',
    secondDateRequired: opts.secondDateRequired,
    paymentTermDays: '',
    reference: '',
    state: '',
    taxInclusive: false,
    reverseCharge: false,
    reason: '',
    linkedDocId: '',
    docType: '',
    warehouseId: '',
    notes: '',
    terms: '',
    lines: [emptyLine()],
  };
}

export function docToForm(d: DocFull, opts: { numberRequired: boolean; secondDateRequired: boolean }, labels: { items: Map<string, string>; accounts: Map<string, string> }): DocFormValues {
  return {
    partyId: d.partyId,
    partyLabel: d.partyName,
    number: d.number,
    numberRequired: opts.numberRequired,
    date: d.date,
    secondDate: d.secondDate ?? '',
    secondDateRequired: opts.secondDateRequired,
    paymentTermDays: d.paymentTermDays === null || d.paymentTermDays === undefined ? '' : String(d.paymentTermDays),
    reference: d.reference ?? '',
    state: d.state ?? '',
    taxInclusive: d.taxInclusive,
    reverseCharge: d.reverseCharge ?? false,
    reason: d.reason ?? '',
    linkedDocId: d.linkedDocId ?? '',
    docType: d.docType ?? '',
    warehouseId: d.warehouseId ?? '',
    notes: d.notes ?? '',
    terms: d.terms ?? '',
    lines: d.lines.map((l): LineValue => {
      const v = fromSavedLine(l);
      const itemLabel = v.itemId ? labels.items.get(v.itemId) : undefined;
      const accountLabel = v.accountId ? labels.accounts.get(v.accountId) : undefined;
      return { ...v, ...(itemLabel ? { itemLabel } : {}), ...(accountLabel ? { accountLabel } : {}) };
    }),
  };
}

const nul = (v: string) => (v.trim() === '' ? null : v.trim());
export const optional = (v: string) => (v.trim() === '' ? undefined : v.trim());

/** Fields every document body shares; each adapter renames them (invoiceDate, placeOfSupply …). */
export function commonBody(v: DocFormValues) {
  return {
    number: optional(v.number),
    date: v.date,
    secondDate: nul(v.secondDate),
    paymentTermDays: v.paymentTermDays === '' ? undefined : Number(v.paymentTermDays),
    reference: nul(v.reference),
    state: optional(v.state),
    taxInclusive: v.taxInclusive,
    reverseCharge: v.reverseCharge,
    reason: nul(v.reason),
    linkedDocId: v.linkedDocId || null,
    notes: nul(v.notes),
    terms: nul(v.terms),
    lines: v.lines.map(toLineBody),
    warehouseId: v.warehouseId ? v.warehouseId : null,
  };
}
