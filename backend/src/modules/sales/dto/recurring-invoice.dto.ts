import { fromDbDate, fromDbDateOrNull, money } from '../../../common/utils/db-values.js';
import { z } from '../../../openapi/zod.js';
import { DocumentLineDto, toDocumentLineDto } from '../../shared/document-line.dto.js';
import { describeRecurrence } from '../../shared/recurrence.js';
import type { RecurringInvoiceFull, RecurringInvoiceRow } from '../repositories/recurring-invoice.repository.js';
import type { GeneratedInvoice } from '../services/recurring-invoice.service.js';

const Party = z.object({ id: z.string(), displayName: z.string() });
const iso = (d: Date | null) => d?.toISOString() ?? null;

export const RecurringInvoiceSummaryDto = z
  .object({
    id: z.string(),
    profileName: z.string(),
    customer: Party,
    frequencyUnit: z.enum(['week', 'month', 'year']),
    frequencyInterval: z.number(),
    frequency: z.string().openapi({ description: '"Every month", "Every 2 weeks", …' }),
    startDate: z.string(),
    endDate: z.string().nullable(),
    nextRunDate: z.string().nullable().openapi({ description: 'Date of the next invoice; null once expired' }),
    lastRunDate: z.string().nullable(),
    status: z.enum(['active', 'stopped', 'expired']),
    autoApprove: z.boolean(),
    total: z.string().openapi({ description: 'Amount of one invoice as of the last edit (each invoice is recomputed when it is made)' }),
    lastError: z.string().nullable(),
    version: z.number(),
  })
  .openapi('RecurringInvoiceSummary');

const RunDto = z.object({
  id: z.string(),
  occurrenceDate: z.string(),
  createdByType: z.enum(['system', 'user']),
  createdAt: z.string(),
  invoice: z
    .object({ id: z.string(), invoiceNumber: z.string(), invoiceDate: z.string(), status: z.string(), total: z.string() })
    .nullable()
    .openapi({ description: 'Null when that draft invoice was deleted' }),
});

export const RecurringInvoiceDto = RecurringInvoiceSummaryDto.extend({
  paymentTermDays: z.number().nullable().openapi({ description: "Null = the customer's own terms" }),
  orderNumber: z.string().nullable(),
  placeOfSupply: z.string(),
  supplyType: z.string(),
  gstTreatment: z.string(),
  customerGstin: z.string().nullable(),
  taxInclusive: z.boolean(),
  subTotal: z.string(),
  discountTotal: z.string(),
  taxableTotal: z.string(),
  cgstTotal: z.string(),
  sgstTotal: z.string(),
  igstTotal: z.string(),
  taxTotal: z.string(),
  roundOff: z.string(),
  notes: z.string().nullable(),
  terms: z.string().nullable(),
  lastErrorAt: z.string().nullable(),
  stoppedAt: z.string().nullable(),
  createdAt: z.string(),
  lines: z.array(DocumentLineDto),
  runCount: z.number().openapi({ description: 'Invoices made by this profile (runs); the latest 100 are listed in runs' }),
  runs: z.array(RunDto),
}).openapi('RecurringInvoice');

export const GeneratedInvoiceDto = z.object({
  occurrenceDate: z.string(),
  invoiceId: z.string(),
  invoiceNumber: z.string(),
  status: z.string().openapi({ description: '"approved" only when the invoice was approved; "draft" otherwise' }),
  total: z.string(),
});

export const RecurringGenerationDto = z.object({ created: z.array(GeneratedInvoiceDto), profile: RecurringInvoiceDto }).openapi('RecurringInvoiceGeneration');

export function toRecurringInvoiceSummaryDto(p: RecurringInvoiceRow): z.output<typeof RecurringInvoiceSummaryDto> {
  return {
    id: p.id,
    profileName: p.profileName,
    customer: p.customer,
    frequencyUnit: p.frequencyUnit,
    frequencyInterval: p.frequencyInterval,
    frequency: describeRecurrence(p.frequencyUnit, p.frequencyInterval),
    startDate: fromDbDate(p.startDate),
    endDate: fromDbDateOrNull(p.endDate),
    nextRunDate: fromDbDateOrNull(p.nextRunDate),
    lastRunDate: fromDbDateOrNull(p.lastRunDate),
    status: p.status,
    autoApprove: p.autoApprove,
    total: money(p.total),
    lastError: p.lastError,
    version: p.version,
  };
}

export function toRecurringInvoiceDto(p: RecurringInvoiceFull): z.output<typeof RecurringInvoiceDto> {
  return {
    ...toRecurringInvoiceSummaryDto(p),
    paymentTermDays: p.paymentTermDays,
    orderNumber: p.orderNumber,
    placeOfSupply: p.placeOfSupply,
    supplyType: p.supplyType,
    gstTreatment: p.gstTreatment,
    customerGstin: p.customerGstin,
    taxInclusive: p.taxInclusive,
    subTotal: money(p.subTotal),
    discountTotal: money(p.discountTotal),
    taxableTotal: money(p.taxableTotal),
    cgstTotal: money(p.cgstTotal),
    sgstTotal: money(p.sgstTotal),
    igstTotal: money(p.igstTotal),
    taxTotal: money(p.taxTotal),
    roundOff: money(p.roundOff),
    notes: p.notes,
    terms: p.terms,
    lastErrorAt: iso(p.lastErrorAt),
    stoppedAt: iso(p.stoppedAt),
    createdAt: p.createdAt.toISOString(),
    lines: p.lines.map(toDocumentLineDto),
    runCount: p._count.runs,
    runs: p.runs.map((r) => ({
      id: r.id,
      occurrenceDate: fromDbDate(r.occurrenceDate),
      createdByType: r.createdByType === 'system' ? 'system' : 'user',
      createdAt: r.createdAt.toISOString(),
      invoice: r.invoice
        ? { id: r.invoice.id, invoiceNumber: r.invoice.invoiceNumber, invoiceDate: fromDbDate(r.invoice.invoiceDate), status: r.invoice.status, total: money(r.invoice.total) }
        : null,
    })),
  };
}

export function toRecurringGenerationDto(r: { created: GeneratedInvoice[]; profile: RecurringInvoiceFull }): z.output<typeof RecurringGenerationDto> {
  return { created: r.created, profile: toRecurringInvoiceDto(r.profile) };
}
