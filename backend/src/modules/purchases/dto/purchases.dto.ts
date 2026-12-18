import { dec, toAmountString } from '../../../common/money/money.js';
import { fromDbDate, money, plain, plainOrNull } from '../../../common/utils/db-values.js';
import type { Bill } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import type { BillFull } from '../repositories/bill.repository.js';
import type { VendorPaymentFull } from '../repositories/vendor-payment.repository.js';

const party = z.object({ id: z.string(), displayName: z.string() });

export const BillSummaryDto = z
  .object({ id: z.string(), billNumber: z.string(), vendor: party, billDate: z.string(), dueDate: z.string(), status: z.string(), overdue: z.boolean(), reverseCharge: z.boolean(), total: z.string(), balanceDue: z.string(), version: z.number() })
  .openapi('BillSummary');

const BillOriginDto = z.object({
  kind: z.enum(['recurring_bill']),
  id: z.string(),
  number: z.string().openapi({ description: 'Recurring bill profile number' }),
  name: z.string(),
});

export const BillDto = z
  .object({
    id: z.string(), billNumber: z.string(), vendor: party, billDate: z.string(), dueDate: z.string(), paymentTermDays: z.number(), orderNumber: z.string().nullable(),
    purchaseOrderId: z.string().nullable().openapi({ description: 'The purchase order this bill bills' }),
    origins: z.array(BillOriginDto).openapi({ description: 'The recurring bill profile this bill was made from, if any' }),
    sourceOfSupply: z.string(), supplyType: z.string(), gstTreatment: z.string(), vendorGstin: z.string().nullable(), reverseCharge: z.boolean(), taxInclusive: z.boolean(),
    subTotal: z.string(), discountTotal: z.string(), taxableTotal: z.string(), cgstTotal: z.string(), sgstTotal: z.string(), igstTotal: z.string(), taxTotal: z.string(),
    roundOff: z.string(), total: z.string().openapi({ description: 'Payable to the vendor (excludes reverse-charge tax)' }),
    amountPaid: z.string().openapi({ description: 'Payments made against the bill' }), creditsApplied: z.string().openapi({ description: 'Vendor credits applied to the bill' }), balanceDue: z.string(),
    status: z.string(), overdue: z.boolean(), notes: z.string().nullable(), approvedAt: z.string().nullable(), voidedAt: z.string().nullable(), voidReason: z.string().nullable(), version: z.number(),
    warehouseId: z.string().nullable().openapi({ description: 'Warehouse the goods of tracked items are received into (set to the primary warehouse at approval when empty)' }),
    lines: z.array(z.object({
      lineNumber: z.number(), itemId: z.string().nullable(), description: z.string(), hsnSac: z.string().nullable(), quantity: z.string(), unit: z.string().nullable(), rate: z.string(),
      discountType: z.string().nullable(), discountValue: z.string().nullable(), taxRateId: z.string().nullable(), taxRatePercent: z.string().nullable(), accountId: z.string(),
      grossAmount: z.string(), discountAmount: z.string(), taxableAmount: z.string(), cgstAmount: z.string(), sgstAmount: z.string(), igstAmount: z.string(), totalAmount: z.string(),
      purchaseOrderLineId: z.string().nullable(),
    })),
  })
  .openapi('Bill');

const isOverdue = (b: Bill, today: string) => (b.status === 'open' || b.status === 'partially_paid') && fromDbDate(b.dueDate) < today;

export function toBillSummaryDto(b: Bill & { vendor: { id: string; displayName: string } }, today: string): z.output<typeof BillSummaryDto> {
  return {
    id: b.id, billNumber: b.billNumber, vendor: b.vendor, billDate: fromDbDate(b.billDate), dueDate: fromDbDate(b.dueDate), status: b.status,
    overdue: isOverdue(b, today), reverseCharge: b.reverseCharge, total: money(b.total), balanceDue: money(b.balanceDue), version: b.version,
  };
}

export function toBillDto(b: BillFull, today: string): z.output<typeof BillDto> {
  return {
    ...toBillSummaryDto(b, today),
    paymentTermDays: b.paymentTermDays, orderNumber: b.orderNumber, purchaseOrderId: b.purchaseOrderId, origins: (b.recurringRuns ?? []).map((r) => ({ kind: 'recurring_bill' as const, id: r.recurringBill.id, number: r.recurringBill.profileNumber, name: r.recurringBill.profileName })), sourceOfSupply: b.sourceOfSupply, supplyType: b.supplyType, gstTreatment: b.gstTreatment,
    vendorGstin: b.vendorGstin, taxInclusive: b.taxInclusive, subTotal: money(b.subTotal), discountTotal: money(b.discountTotal), taxableTotal: money(b.taxableTotal),
    cgstTotal: money(b.cgstTotal), sgstTotal: money(b.sgstTotal), igstTotal: money(b.igstTotal), taxTotal: money(b.taxTotal), roundOff: money(b.roundOff),
    amountPaid: toAmountString(dec(money(b.amountPaid)).minus(dec(money(b.creditsApplied)))), creditsApplied: money(b.creditsApplied), notes: b.notes, approvedAt: b.approvedAt?.toISOString() ?? null, voidedAt: b.voidedAt?.toISOString() ?? null, voidReason: b.voidReason, warehouseId: b.warehouseId,
    lines: b.lines.map((l) => ({
      lineNumber: l.lineNumber, itemId: l.itemId, description: l.description, hsnSac: l.hsnSac, quantity: plain(l.quantity), unit: l.unit, rate: plain(l.rate),
      discountType: l.discountType, discountValue: plainOrNull(l.discountValue), taxRateId: l.taxRateId, taxRatePercent: plainOrNull(l.taxRatePercent), accountId: l.accountId,
      grossAmount: money(l.grossAmount), discountAmount: money(l.discountAmount), taxableAmount: money(l.taxableAmount), cgstAmount: money(l.cgstAmount),
      sgstAmount: money(l.sgstAmount), igstAmount: money(l.igstAmount), totalAmount: money(l.totalAmount), purchaseOrderLineId: l.purchaseOrderLineId,
    })),
  };
}

export const VendorPaymentDto = z
  .object({
    id: z.string(), paymentNumber: z.string(), vendor: party, paymentDate: z.string(), amount: z.string(), amountApplied: z.string(), unusedAmount: z.string(),
    mode: z.string(), paidThroughAccountId: z.string(), reference: z.string().nullable(), notes: z.string().nullable(), status: z.string(),
    voidedAt: z.string().nullable(), voidReason: z.string().nullable(),
    allocations: z.array(z.object({ billId: z.string(), billNumber: z.string(), amount: z.string() })), version: z.number(),
  })
  .openapi('VendorPayment');

export function toVendorPaymentDto(p: VendorPaymentFull): z.output<typeof VendorPaymentDto> {
  const amount = money(p.amount);
  const applied = money(p.amountApplied);
  return {
    id: p.id, paymentNumber: p.paymentNumber, vendor: p.vendor, paymentDate: fromDbDate(p.paymentDate), amount, amountApplied: applied,
    unusedAmount: toAmountString(dec(amount).minus(dec(applied))), mode: p.mode, paidThroughAccountId: p.paidThroughAccountId, reference: p.reference, notes: p.notes,
    status: p.status, voidedAt: p.voidedAt?.toISOString() ?? null, voidReason: p.voidReason,
    allocations: p.allocations.map((a) => ({ billId: a.billId, billNumber: a.bill.billNumber, amount: money(a.amount) })), version: p.version,
  };
}
