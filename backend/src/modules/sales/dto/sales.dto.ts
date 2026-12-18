import { dec, toAmountString } from '../../../common/money/money.js';
import { fromDbDate, money, plain, plainOrNull } from '../../../common/utils/db-values.js';
import type { Invoice } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import type { InvoiceFull } from '../repositories/invoice.repository.js';
import type { PaymentFull } from '../repositories/payment.repository.js';

const amounts = {
  subTotal: z.string(), discountTotal: z.string(), taxableTotal: z.string(), cgstTotal: z.string(), sgstTotal: z.string(), igstTotal: z.string(),
  taxTotal: z.string(), roundOff: z.string(), total: z.string(),
  amountPaid: z.string().openapi({ description: 'Payments received against the invoice' }),
  creditsApplied: z.string().openapi({ description: 'Credit notes applied to the invoice' }),
  balanceDue: z.string(),
};

export const InvoiceSummaryDto = z
  .object({
    id: z.string(), invoiceNumber: z.string(), customer: z.object({ id: z.string(), displayName: z.string() }), invoiceDate: z.string(), dueDate: z.string(),
    status: z.string(), overdue: z.boolean(), total: z.string(), balanceDue: z.string(), version: z.number(),
  })
  .openapi('InvoiceSummary');

const InvoiceOriginDto = z.object({
  kind: z.enum(['recurring_invoice', 'delivery_challan', 'project']),
  id: z.string(),
  number: z.string().openapi({ description: 'Profile name, challan number or project name' }),
});

/** Where an invoice came from, each document once. */
function invoiceOrigins(i: InvoiceFull): z.output<typeof InvoiceOriginDto>[] {
  const all = [
    ...(i.recurringRuns ?? []).map((r) => ({ kind: 'recurring_invoice' as const, id: r.recurringInvoice.id, number: r.recurringInvoice.profileName })),
    ...(i.deliveryChallans ?? []).map((c) => ({ kind: 'delivery_challan' as const, id: c.id, number: c.challanNumber })),
    ...(i.projectInvoices ?? []).map((p) => ({ kind: 'project' as const, id: p.project.id, number: p.project.projectName })),
  ];
  return all.filter((o, n) => all.findIndex((x) => x.kind === o.kind && x.id === o.id) === n);
}

export const InvoiceDto = z
  .object({
    id: z.string(), invoiceNumber: z.string(), customer: z.object({ id: z.string(), displayName: z.string() }),
    invoiceDate: z.string(), dueDate: z.string(), paymentTermDays: z.number(), orderNumber: z.string().nullable(),
    estimateId: z.string().nullable().openapi({ description: 'The estimate this invoice was converted from' }),
    salesOrderId: z.string().nullable().openapi({ description: 'The sales order this invoice bills' }),
    origins: z.array(InvoiceOriginDto).openapi({ description: 'Documents this invoice was made from: a recurring invoice profile, a delivery challan or a project' }),
    placeOfSupply: z.string(), supplyType: z.string(), gstTreatment: z.string(), customerGstin: z.string().nullable(),
    billingAddress: z.unknown().nullable(), shippingAddress: z.unknown().nullable(), taxInclusive: z.boolean(),
    ...amounts,
    status: z.string(), overdue: z.boolean(), notes: z.string().nullable(), terms: z.string().nullable(),
    approvedAt: z.string().nullable(), sentAt: z.string().nullable(), voidedAt: z.string().nullable(), voidReason: z.string().nullable(),
    warehouseId: z.string().nullable().openapi({ description: 'Warehouse the goods of tracked items leave from (set to the primary warehouse at approval when empty)' }),
    version: z.number(),
    lines: z.array(z.object({
      lineNumber: z.number(), itemId: z.string().nullable(), description: z.string(), hsnSac: z.string().nullable(), quantity: z.string(), unit: z.string().nullable(),
      rate: z.string(), discountType: z.string().nullable(), discountValue: z.string().nullable(), taxRateId: z.string().nullable(), taxRatePercent: z.string().nullable(),
      accountId: z.string(), grossAmount: z.string(), discountAmount: z.string(), taxableAmount: z.string(), cgstAmount: z.string(), sgstAmount: z.string(),
      igstAmount: z.string(), totalAmount: z.string(), salesOrderLineId: z.string().nullable(),
    })),
  })
  .openapi('Invoice');

const isOverdue = (i: Invoice, today: string) => ['approved', 'sent', 'partially_paid'].includes(i.status) && fromDbDate(i.dueDate) < today;

export function toInvoiceSummaryDto(i: Invoice & { customer: { id: string; displayName: string } }, today: string): z.output<typeof InvoiceSummaryDto> {
  return {
    id: i.id, invoiceNumber: i.invoiceNumber, customer: i.customer, invoiceDate: fromDbDate(i.invoiceDate), dueDate: fromDbDate(i.dueDate),
    status: i.status, overdue: isOverdue(i, today), total: money(i.total), balanceDue: money(i.balanceDue), version: i.version,
  };
}

export function toInvoiceDto(i: InvoiceFull, today: string): z.output<typeof InvoiceDto> {
  return {
    ...toInvoiceSummaryDto(i, today),
    paymentTermDays: i.paymentTermDays, orderNumber: i.orderNumber, estimateId: i.estimateId, salesOrderId: i.salesOrderId, origins: invoiceOrigins(i), placeOfSupply: i.placeOfSupply, supplyType: i.supplyType,
    gstTreatment: i.gstTreatment, customerGstin: i.customerGstin, billingAddress: i.billingAddress ?? null, shippingAddress: i.shippingAddress ?? null,
    taxInclusive: i.taxInclusive, subTotal: money(i.subTotal), discountTotal: money(i.discountTotal), taxableTotal: money(i.taxableTotal),
    cgstTotal: money(i.cgstTotal), sgstTotal: money(i.sgstTotal), igstTotal: money(i.igstTotal), taxTotal: money(i.taxTotal), roundOff: money(i.roundOff),
    amountPaid: toAmountString(dec(money(i.amountPaid)).minus(dec(money(i.creditsApplied)))), creditsApplied: money(i.creditsApplied), notes: i.notes, terms: i.terms, approvedAt: i.approvedAt?.toISOString() ?? null, sentAt: i.sentAt?.toISOString() ?? null,
    voidedAt: i.voidedAt?.toISOString() ?? null, voidReason: i.voidReason, warehouseId: i.warehouseId,
    lines: i.lines.map((l) => ({
      lineNumber: l.lineNumber, itemId: l.itemId, description: l.description, hsnSac: l.hsnSac, quantity: plain(l.quantity), unit: l.unit, rate: plain(l.rate),
      discountType: l.discountType, discountValue: plainOrNull(l.discountValue), taxRateId: l.taxRateId, taxRatePercent: plainOrNull(l.taxRatePercent),
      accountId: l.accountId, grossAmount: money(l.grossAmount), discountAmount: money(l.discountAmount), taxableAmount: money(l.taxableAmount),
      cgstAmount: money(l.cgstAmount), sgstAmount: money(l.sgstAmount), igstAmount: money(l.igstAmount), totalAmount: money(l.totalAmount),
      salesOrderLineId: l.salesOrderLineId,
    })),
  };
}

export const PaymentDto = z
  .object({
    id: z.string(), paymentNumber: z.string(), customer: z.object({ id: z.string(), displayName: z.string() }), paymentDate: z.string(),
    amount: z.string(), amountApplied: z.string(), unusedAmount: z.string(), mode: z.string(), depositAccountId: z.string(),
    reference: z.string().nullable(), notes: z.string().nullable(), status: z.string(), voidedAt: z.string().nullable(), voidReason: z.string().nullable(),
    allocations: z.array(z.object({ invoiceId: z.string(), invoiceNumber: z.string(), amount: z.string() })),
    version: z.number(),
  })
  .openapi('CustomerPayment');

export function toPaymentDto(p: PaymentFull): z.output<typeof PaymentDto> {
  const amount = money(p.amount);
  const applied = money(p.amountApplied);
  return {
    id: p.id, paymentNumber: p.paymentNumber, customer: p.customer, paymentDate: fromDbDate(p.paymentDate), amount, amountApplied: applied,
    unusedAmount: toAmountString(dec(amount).minus(dec(applied))),
    mode: p.mode, depositAccountId: p.depositAccountId, reference: p.reference, notes: p.notes, status: p.status,
    voidedAt: p.voidedAt?.toISOString() ?? null, voidReason: p.voidReason,
    allocations: p.allocations.map((a) => ({ invoiceId: a.invoiceId, invoiceNumber: a.invoice.invoiceNumber, amount: money(a.amount) })),
    version: p.version,
  };
}
