import { fromDbDate, money, plain, plainOrNull } from '../../../common/utils/db-values.js';
import type { CreditNote } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import type { CreditNoteFull } from '../repositories/credit-note.repository.js';

const Party = z.object({ id: z.string(), displayName: z.string() });

export const CreditNoteSummaryDto = z
  .object({
    id: z.string(), creditNoteNumber: z.string(), customer: Party, creditNoteDate: z.string(), status: z.string(),
    total: z.string(), balance: z.string(), version: z.number(),
  })
  .openapi('CreditNoteSummary');

export const CreditNoteDto = z
  .object({
    id: z.string(), creditNoteNumber: z.string(), customer: Party, creditNoteDate: z.string(), status: z.string(),
    invoice: z.object({ id: z.string(), invoiceNumber: z.string() }).nullable(), reason: z.string().nullable(),
    placeOfSupply: z.string(), supplyType: z.string(), gstTreatment: z.string(), customerGstin: z.string().nullable(), taxInclusive: z.boolean(),
    subTotal: z.string(), discountTotal: z.string(), taxableTotal: z.string(), cgstTotal: z.string(), sgstTotal: z.string(), igstTotal: z.string(),
    taxTotal: z.string(), roundOff: z.string(), total: z.string(), amountApplied: z.string(), amountRefunded: z.string(), balance: z.string(),
    notes: z.string().nullable(), approvedAt: z.string().nullable(), voidedAt: z.string().nullable(), voidReason: z.string().nullable(), version: z.number(),
    warehouseId: z.string().nullable().openapi({ description: 'Warehouse returned goods of tracked items go back into (set to the primary warehouse at approval when empty)' }),
    lines: z.array(z.object({
      lineNumber: z.number(), itemId: z.string().nullable(), description: z.string(), hsnSac: z.string().nullable(), quantity: z.string(), unit: z.string().nullable(),
      rate: z.string(), discountType: z.string().nullable(), discountValue: z.string().nullable(), taxRateId: z.string().nullable(), taxRatePercent: z.string().nullable(),
      accountId: z.string(), taxableAmount: z.string(), cgstAmount: z.string(), sgstAmount: z.string(), igstAmount: z.string(), totalAmount: z.string(),
    })),
    applications: z.array(z.object({ id: z.string(), invoiceId: z.string(), invoiceNumber: z.string(), appliedDate: z.string(), amount: z.string() })),
    refunds: z.array(z.object({ id: z.string(), refundDate: z.string(), amount: z.string(), mode: z.string(), paidFromAccountId: z.string(), reference: z.string().nullable(), status: z.string(), voidReason: z.string().nullable() })),
  })
  .openapi('CreditNote');

export function toCreditNoteSummaryDto(n: CreditNote & { customer: { id: string; displayName: string } }): z.output<typeof CreditNoteSummaryDto> {
  return { id: n.id, creditNoteNumber: n.creditNoteNumber, customer: n.customer, creditNoteDate: fromDbDate(n.creditNoteDate), status: n.status, total: money(n.total), balance: money(n.balance), version: n.version };
}

export function toCreditNoteDto(n: CreditNoteFull): z.output<typeof CreditNoteDto> {
  return {
    ...toCreditNoteSummaryDto(n),
    invoice: n.invoice, reason: n.reason, placeOfSupply: n.placeOfSupply, supplyType: n.supplyType, gstTreatment: n.gstTreatment, customerGstin: n.customerGstin,
    taxInclusive: n.taxInclusive, subTotal: money(n.subTotal), discountTotal: money(n.discountTotal), taxableTotal: money(n.taxableTotal),
    cgstTotal: money(n.cgstTotal), sgstTotal: money(n.sgstTotal), igstTotal: money(n.igstTotal), taxTotal: money(n.taxTotal), roundOff: money(n.roundOff),
    amountApplied: money(n.amountApplied), amountRefunded: money(n.amountRefunded), notes: n.notes,
    approvedAt: n.approvedAt?.toISOString() ?? null, voidedAt: n.voidedAt?.toISOString() ?? null, voidReason: n.voidReason, warehouseId: n.warehouseId,
    lines: n.lines.map((l) => ({
      lineNumber: l.lineNumber, itemId: l.itemId, description: l.description, hsnSac: l.hsnSac, quantity: plain(l.quantity), unit: l.unit, rate: plain(l.rate),
      discountType: l.discountType, discountValue: plainOrNull(l.discountValue), taxRateId: l.taxRateId, taxRatePercent: plainOrNull(l.taxRatePercent),
      accountId: l.accountId, taxableAmount: money(l.taxableAmount), cgstAmount: money(l.cgstAmount), sgstAmount: money(l.sgstAmount), igstAmount: money(l.igstAmount), totalAmount: money(l.totalAmount),
    })),
    applications: n.applications.map((a) => ({ id: a.id, invoiceId: a.invoiceId, invoiceNumber: a.invoice.invoiceNumber, appliedDate: fromDbDate(a.appliedDate), amount: money(a.amount) })),
    refunds: n.refunds.map((r) => ({ id: r.id, refundDate: fromDbDate(r.refundDate), amount: money(r.amount), mode: r.mode, paidFromAccountId: r.paidFromAccountId, reference: r.reference, status: r.status, voidReason: r.voidReason })),
  };
}
