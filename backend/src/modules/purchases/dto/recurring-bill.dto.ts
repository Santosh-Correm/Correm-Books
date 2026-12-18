import { fromDbDate, fromDbDateOrNull, money, plain, plainOrNull } from '../../../common/utils/db-values.js';
import { z } from '../../../openapi/zod.js';
import { describeRecurrence } from '../../shared/recurrence.js';
import type { RecurringBillSummary } from '../repositories/recurring-bill.repository.js';
import type { GenerationResult, RecurringBillView } from '../services/recurring-bill.service.js';

const Party = z.object({ id: z.string(), displayName: z.string() });
const Status = z.enum(['active', 'stopped', 'expired']);
const Unit = z.enum(['week', 'month', 'year']);

export const RecurringBillSummaryDto = z
  .object({
    id: z.string(), profileNumber: z.string(), profileName: z.string(), vendor: Party,
    frequencyUnit: Unit, frequencyInterval: z.number(), schedule: z.string().openapi({ description: '"Every month", "Every 2 weeks" …' }),
    startDate: z.string(), endDate: z.string().nullable(), nextRunDate: z.string().nullable(), lastRunDate: z.string().nullable(),
    status: Status, autoApprove: z.boolean(), total: z.string(), lastError: z.string().nullable(), version: z.number(),
  })
  .openapi('RecurringBillSummary');

export const RecurringBillDto = RecurringBillSummaryDto.extend({
  paymentTermDays: z.number().nullable().openapi({ description: "Payment terms of each bill in days; null = the vendor's terms" }),
  orderNumber: z.string().nullable(),
  sourceOfSupply: z.string(), supplyType: z.string(), gstTreatment: z.string(), vendorGstin: z.string().nullable(), reverseCharge: z.boolean(), taxInclusive: z.boolean(),
  subTotal: z.string(), discountTotal: z.string(), taxableTotal: z.string(), cgstTotal: z.string(), sgstTotal: z.string(), igstTotal: z.string(), taxTotal: z.string(), roundOff: z.string(),
  notes: z.string().nullable(), lastErrorAt: z.string().nullable(), stoppedAt: z.string().nullable(), createdAt: z.string(),
  lines: z.array(z.object({
    lineNumber: z.number(), itemId: z.string().nullable(), description: z.string(), hsnSac: z.string().nullable(), quantity: z.string(), unit: z.string().nullable(), rate: z.string(),
    discountType: z.string().nullable(), discountValue: z.string().nullable(), taxRateId: z.string().nullable(), taxRatePercent: z.string().nullable(), accountId: z.string(),
    grossAmount: z.string(), discountAmount: z.string(), taxableAmount: z.string(), cgstAmount: z.string(), sgstAmount: z.string(), igstAmount: z.string(), totalAmount: z.string(),
  })),
  runs: z.array(z.object({
    occurrenceDate: z.string(), createdByType: z.enum(['system', 'user']), createdAt: z.string(),
    bill: z.object({ id: z.string(), billNumber: z.string(), billDate: z.string(), status: z.string(), total: z.string() }).nullable().openapi({ description: 'Null when that draft bill was deleted' }),
  })).openapi({ description: 'Bills made by the profile, most recent first (up to 100)' }),
  runCount: z.number(),
}).openapi('RecurringBill');

export const RecurringBillGenerationDto = z
  .object({
    created: z.number(),
    bills: z.array(z.object({ id: z.string(), billNumber: z.string(), occurrenceDate: z.string(), status: z.string() })),
    error: z.string().nullable().openapi({ description: 'Why the pass stopped, or a bill stayed a draft; null when all went well' }),
    profile: RecurringBillDto,
  })
  .openapi('RecurringBillGeneration');

export function toRecurringBillSummaryDto(p: RecurringBillSummary): z.output<typeof RecurringBillSummaryDto> {
  return {
    id: p.id, profileNumber: p.profileNumber, profileName: p.profileName, vendor: p.vendor,
    frequencyUnit: p.frequencyUnit, frequencyInterval: p.frequencyInterval, schedule: describeRecurrence(p.frequencyUnit, p.frequencyInterval),
    startDate: fromDbDate(p.startDate), endDate: fromDbDateOrNull(p.endDate), nextRunDate: fromDbDateOrNull(p.nextRunDate), lastRunDate: fromDbDateOrNull(p.lastRunDate),
    status: p.status, autoApprove: p.autoApprove, total: money(p.total), lastError: p.lastError, version: p.version,
  };
}

export function toRecurringBillDto(v: RecurringBillView): z.output<typeof RecurringBillDto> {
  const p = v.profile;
  return {
    ...toRecurringBillSummaryDto(p),
    paymentTermDays: p.paymentTermDays, orderNumber: p.orderNumber,
    sourceOfSupply: p.sourceOfSupply, supplyType: p.supplyType, gstTreatment: p.gstTreatment, vendorGstin: p.vendorGstin, reverseCharge: p.reverseCharge, taxInclusive: p.taxInclusive,
    subTotal: money(p.subTotal), discountTotal: money(p.discountTotal), taxableTotal: money(p.taxableTotal), cgstTotal: money(p.cgstTotal), sgstTotal: money(p.sgstTotal),
    igstTotal: money(p.igstTotal), taxTotal: money(p.taxTotal), roundOff: money(p.roundOff),
    notes: p.notes, lastErrorAt: p.lastErrorAt?.toISOString() ?? null, stoppedAt: p.stoppedAt?.toISOString() ?? null, createdAt: p.createdAt.toISOString(),
    lines: p.lines.map((l) => ({
      lineNumber: l.lineNumber, itemId: l.itemId, description: l.description, hsnSac: l.hsnSac, quantity: plain(l.quantity), unit: l.unit, rate: plain(l.rate),
      discountType: l.discountType, discountValue: plainOrNull(l.discountValue), taxRateId: l.taxRateId, taxRatePercent: plainOrNull(l.taxRatePercent), accountId: l.accountId,
      grossAmount: money(l.grossAmount), discountAmount: money(l.discountAmount), taxableAmount: money(l.taxableAmount), cgstAmount: money(l.cgstAmount),
      sgstAmount: money(l.sgstAmount), igstAmount: money(l.igstAmount), totalAmount: money(l.totalAmount),
    })),
    runs: v.runs.map((r) => ({
      occurrenceDate: fromDbDate(r.occurrenceDate),
      createdByType: r.createdByType === 'system' ? 'system' : 'user',
      createdAt: r.createdAt.toISOString(),
      bill: r.bill ? { id: r.bill.id, billNumber: r.bill.billNumber, billDate: fromDbDate(r.bill.billDate), status: r.bill.status, total: money(r.bill.total) } : null,
    })),
    runCount: v.runCount,
  };
}

export function toRecurringBillGenerationDto(r: GenerationResult, v: RecurringBillView): z.output<typeof RecurringBillGenerationDto> {
  return { created: r.created, bills: r.bills, error: r.error, profile: toRecurringBillDto(v) };
}
