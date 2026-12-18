import { fromDbDate, money, plain, plainOrNull } from '../../../common/utils/db-values.js';
import { z } from '../../../openapi/zod.js';
import type { PurchaseReturnFull, PurchaseReturnSummary } from '../repositories/purchase-return.repository.js';
import { billAcceptsReturns, displayStatusOf, isCredited, type ReturnableView } from '../services/purchase-return.service.js';

const Party = z.object({ id: z.string(), displayName: z.string() });
const LinkedVendorCredit = z.object({ id: z.string(), vendorCreditNumber: z.string(), status: z.string() }).nullable();
const Status = z.enum(['draft', 'returned', 'credited', 'void']).openapi({ description: 'draft · returned · credited (returned, with a vendor credit that is not void) · void' });

export const PurchaseReturnSummaryDto = z
  .object({
    id: z.string(), purchaseReturnNumber: z.string(), vendor: Party, bill: z.object({ id: z.string(), billNumber: z.string() }), returnDate: z.string(),
    status: Status, total: z.string(), vendorCredit: LinkedVendorCredit, version: z.number(),
  })
  .openapi('PurchaseReturnSummary');

export const PurchaseReturnDto = z
  .object({
    id: z.string(), purchaseReturnNumber: z.string(), vendor: Party, bill: z.object({ id: z.string(), billNumber: z.string(), billDate: z.string(), status: z.string() }),
    returnDate: z.string(), status: Status, credited: z.boolean(), vendorCredit: LinkedVendorCredit.openapi({ description: 'The vendor credit made from this return (cleared if that draft is deleted)' }),
    reason: z.string().nullable(), sourceOfSupply: z.string(), supplyType: z.string(), gstTreatment: z.string(), vendorGstin: z.string().nullable(), reverseCharge: z.boolean(), taxInclusive: z.boolean(),
    subTotal: z.string(), discountTotal: z.string(), taxableTotal: z.string(), cgstTotal: z.string(), sgstTotal: z.string(), igstTotal: z.string(), taxTotal: z.string(),
    roundOff: z.string(), total: z.string().openapi({ description: 'Value of the goods returned (excludes reverse-charge tax, like the bill)' }),
    notes: z.string().nullable(), returnedAt: z.string().nullable(), voidedAt: z.string().nullable(), voidReason: z.string().nullable(), version: z.number(),
    lines: z.array(z.object({
      lineNumber: z.number(), billLineId: z.string(), itemId: z.string().nullable(), description: z.string(), hsnSac: z.string().nullable(), quantity: z.string(), unit: z.string().nullable(),
      rate: z.string(), discountType: z.string().nullable(), discountValue: z.string().nullable(), taxRateId: z.string().nullable(), taxRatePercent: z.string().nullable(), accountId: z.string(),
      grossAmount: z.string(), discountAmount: z.string(), taxableAmount: z.string(), cgstAmount: z.string(), sgstAmount: z.string(), igstAmount: z.string(), totalAmount: z.string(),
    })),
  })
  .openapi('PurchaseReturn');

export const ReturnableQuantitiesDto = z
  .object({
    billId: z.string(), billNumber: z.string(), billDate: z.string(), billStatus: z.string(), vendor: Party,
    returnable: z.boolean().openapi({ description: 'Whether goods can be returned against this bill (approved and not void)' }),
    sourceOfSupply: z.string(), supplyType: z.string(), reverseCharge: z.boolean(), taxInclusive: z.boolean(),
    lines: z.array(z.object({
      billLineId: z.string(), lineNumber: z.number(), itemId: z.string().nullable(), description: z.string(), hsnSac: z.string().nullable(), unit: z.string().nullable(),
      rate: z.string(), discountType: z.string().nullable(), discountValue: z.string().nullable(), taxRatePercent: z.string().nullable(),
      billed: z.string(), returned: z.string().openapi({ description: 'On other purchase returns that are not void (drafts included)' }), returnable: z.string(),
    })),
  })
  .openapi('ReturnableQuantities');

const linkedCredit = (r: Pick<PurchaseReturnFull, 'vendorCredit'>) => (r.vendorCredit ? { id: r.vendorCredit.id, vendorCreditNumber: r.vendorCredit.vendorCreditNumber, status: r.vendorCredit.status } : null);

export function toPurchaseReturnSummaryDto(r: PurchaseReturnSummary): z.output<typeof PurchaseReturnSummaryDto> {
  return {
    id: r.id, purchaseReturnNumber: r.purchaseReturnNumber, vendor: r.vendor, bill: { id: r.bill.id, billNumber: r.bill.billNumber }, returnDate: fromDbDate(r.returnDate),
    status: displayStatusOf(r), total: money(r.total), vendorCredit: linkedCredit(r), version: r.version,
  };
}

export function toPurchaseReturnDto(r: PurchaseReturnFull): z.output<typeof PurchaseReturnDto> {
  return {
    ...toPurchaseReturnSummaryDto(r),
    bill: { id: r.bill.id, billNumber: r.bill.billNumber, billDate: fromDbDate(r.bill.billDate), status: r.bill.status },
    credited: r.status === 'returned' && isCredited(r),
    reason: r.reason, sourceOfSupply: r.sourceOfSupply, supplyType: r.supplyType, gstTreatment: r.gstTreatment, vendorGstin: r.vendorGstin, reverseCharge: r.reverseCharge, taxInclusive: r.taxInclusive,
    subTotal: money(r.subTotal), discountTotal: money(r.discountTotal), taxableTotal: money(r.taxableTotal), cgstTotal: money(r.cgstTotal), sgstTotal: money(r.sgstTotal), igstTotal: money(r.igstTotal),
    taxTotal: money(r.taxTotal), roundOff: money(r.roundOff), notes: r.notes,
    returnedAt: r.returnedAt?.toISOString() ?? null, voidedAt: r.voidedAt?.toISOString() ?? null, voidReason: r.voidReason,
    lines: r.lines.map((l) => ({
      lineNumber: l.lineNumber, billLineId: l.billLineId, itemId: l.itemId, description: l.description, hsnSac: l.hsnSac, quantity: plain(l.quantity), unit: l.unit, rate: plain(l.rate),
      discountType: l.discountType, discountValue: plainOrNull(l.discountValue), taxRateId: l.taxRateId, taxRatePercent: plainOrNull(l.taxRatePercent), accountId: l.accountId,
      grossAmount: money(l.grossAmount), discountAmount: money(l.discountAmount), taxableAmount: money(l.taxableAmount), cgstAmount: money(l.cgstAmount), sgstAmount: money(l.sgstAmount),
      igstAmount: money(l.igstAmount), totalAmount: money(l.totalAmount),
    })),
  };
}

export function toReturnableQuantitiesDto(v: ReturnableView): z.output<typeof ReturnableQuantitiesDto> {
  const b = v.bill;
  return {
    billId: b.id, billNumber: b.billNumber, billDate: fromDbDate(b.billDate), billStatus: b.status, vendor: b.vendor, returnable: billAcceptsReturns(b.status),
    sourceOfSupply: b.sourceOfSupply, supplyType: b.supplyType, reverseCharge: b.reverseCharge, taxInclusive: b.taxInclusive,
    lines: v.lines.map(({ line: l, billed, returned, returnable: left }) => ({
      billLineId: l.id, lineNumber: l.lineNumber, itemId: l.itemId, description: l.description, hsnSac: l.hsnSac, unit: l.unit, rate: plain(l.rate),
      discountType: l.discountType, discountValue: plainOrNull(l.discountValue), taxRatePercent: plainOrNull(l.taxRatePercent),
      billed: plain(billed), returned: plain(returned), returnable: plain(left),
    })),
  };
}
