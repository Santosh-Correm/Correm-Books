import { fromDbDate, money } from '../../../common/utils/db-values.js';
import type { PurchaseOrder } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import { billingProgress, OrderLineDto, toOrderLineDto } from '../../shared/document-line.dto.js';
import type { PurchaseOrderView } from '../services/purchase-order.service.js';

const Party = z.object({ id: z.string(), displayName: z.string() });
const iso = (d: Date | null) => d?.toISOString() ?? null;

export const PurchaseOrderSummaryDto = z
  .object({
    id: z.string(), purchaseOrderNumber: z.string(), vendor: Party, orderDate: z.string(), expectedDeliveryDate: z.string().nullable(), reference: z.string().nullable(),
    status: z.string(), total: z.string(), version: z.number(),
  })
  .openapi('PurchaseOrderSummary');

export const PurchaseOrderDto = PurchaseOrderSummaryDto.extend({
  sourceOfSupply: z.string(), supplyType: z.string(), gstTreatment: z.string(), vendorGstin: z.string().nullable(), reverseCharge: z.boolean(), taxInclusive: z.boolean(),
  subTotal: z.string(), discountTotal: z.string(), taxableTotal: z.string(), cgstTotal: z.string(), sgstTotal: z.string(), igstTotal: z.string(),
  taxTotal: z.string(), roundOff: z.string(),
  billedStatus: z.enum(['not_billed', 'partially_billed', 'billed']),
  autoClosed: z.boolean(), notes: z.string().nullable(),
  issuedAt: z.string().nullable(), closedAt: z.string().nullable(), voidedAt: z.string().nullable(), voidReason: z.string().nullable(),
  bills: z.array(z.object({ id: z.string(), billNumber: z.string(), status: z.string() })),
  lines: z.array(OrderLineDto),
}).openapi('PurchaseOrder');

export function toPurchaseOrderSummaryDto(p: PurchaseOrder & { vendor: { id: string; displayName: string } }): z.output<typeof PurchaseOrderSummaryDto> {
  return {
    id: p.id, purchaseOrderNumber: p.purchaseOrderNumber, vendor: p.vendor, orderDate: fromDbDate(p.orderDate),
    expectedDeliveryDate: p.expectedDeliveryDate ? fromDbDate(p.expectedDeliveryDate) : null, reference: p.reference, status: p.status, total: money(p.total), version: p.version,
  };
}

export function toPurchaseOrderDto({ order: p, quantities }: PurchaseOrderView): z.output<typeof PurchaseOrderDto> {
  const byLine = new Map(quantities.map((q) => [q.lineId, q]));
  return {
    ...toPurchaseOrderSummaryDto(p),
    sourceOfSupply: p.sourceOfSupply, supplyType: p.supplyType, gstTreatment: p.gstTreatment, vendorGstin: p.vendorGstin, reverseCharge: p.reverseCharge, taxInclusive: p.taxInclusive,
    subTotal: money(p.subTotal), discountTotal: money(p.discountTotal), taxableTotal: money(p.taxableTotal), cgstTotal: money(p.cgstTotal), sgstTotal: money(p.sgstTotal),
    igstTotal: money(p.igstTotal), taxTotal: money(p.taxTotal), roundOff: money(p.roundOff),
    billedStatus: billingProgress(quantities, 'billed'),
    autoClosed: p.autoClosed, notes: p.notes,
    issuedAt: iso(p.issuedAt), closedAt: iso(p.closedAt), voidedAt: iso(p.voidedAt), voidReason: p.voidReason,
    bills: p.bills,
    lines: p.lines.map((l) => toOrderLineDto(l, byLine.get(l.id))),
  };
}
