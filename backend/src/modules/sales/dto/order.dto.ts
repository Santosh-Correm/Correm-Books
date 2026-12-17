import { fromDbDate, money } from '../../../common/utils/db-values.js';
import type { Estimate, SalesOrder } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import { billingProgress, DocumentLineDto, OrderLineDto, toDocumentLineDto, toOrderLineDto } from '../../shared/document-line.dto.js';
import type { EstimateFull } from '../repositories/order.repository.js';
import type { SalesOrderView } from '../services/sales-order.service.js';

const Party = z.object({ id: z.string(), displayName: z.string() });
const totals = {
  subTotal: z.string(), discountTotal: z.string(), taxableTotal: z.string(), cgstTotal: z.string(), sgstTotal: z.string(), igstTotal: z.string(),
  taxTotal: z.string(), roundOff: z.string(), total: z.string(),
};
const Linked = (numberField: string) => z.array(z.object({ id: z.string(), [numberField]: z.string(), status: z.string() }));

type Totals = Pick<Estimate, 'subTotal' | 'discountTotal' | 'taxableTotal' | 'cgstTotal' | 'sgstTotal' | 'igstTotal' | 'taxTotal' | 'roundOff' | 'total'>;
const totalsOf = (d: Totals) => ({
  subTotal: money(d.subTotal), discountTotal: money(d.discountTotal), taxableTotal: money(d.taxableTotal), cgstTotal: money(d.cgstTotal), sgstTotal: money(d.sgstTotal),
  igstTotal: money(d.igstTotal), taxTotal: money(d.taxTotal), roundOff: money(d.roundOff), total: money(d.total),
});
const iso = (d: Date | null) => d?.toISOString() ?? null;

export const EstimateSummaryDto = z
  .object({ id: z.string(), estimateNumber: z.string(), customer: Party, estimateDate: z.string(), expiryDate: z.string().nullable(), reference: z.string().nullable(), status: z.string(), total: z.string(), version: z.number() })
  .openapi('EstimateSummary');

export const EstimateDto = EstimateSummaryDto.extend({
  placeOfSupply: z.string(), supplyType: z.string(), gstTreatment: z.string(), customerGstin: z.string().nullable(), taxInclusive: z.boolean(),
  ...totals,
  notes: z.string().nullable(), terms: z.string().nullable(),
  sentAt: z.string().nullable(), acceptedAt: z.string().nullable(), declinedAt: z.string().nullable(), convertedAt: z.string().nullable(),
  invoices: Linked('invoiceNumber'), salesOrders: Linked('salesOrderNumber'),
  lines: z.array(DocumentLineDto),
}).openapi('Estimate');

export function toEstimateSummaryDto(e: Estimate & { customer: { id: string; displayName: string } }): z.output<typeof EstimateSummaryDto> {
  return {
    id: e.id, estimateNumber: e.estimateNumber, customer: e.customer, estimateDate: fromDbDate(e.estimateDate), expiryDate: e.expiryDate ? fromDbDate(e.expiryDate) : null,
    reference: e.reference, status: e.status, total: money(e.total), version: e.version,
  };
}

export function toEstimateDto(e: EstimateFull): z.output<typeof EstimateDto> {
  return {
    ...toEstimateSummaryDto(e),
    placeOfSupply: e.placeOfSupply, supplyType: e.supplyType, gstTreatment: e.gstTreatment, customerGstin: e.customerGstin, taxInclusive: e.taxInclusive,
    ...totalsOf(e),
    notes: e.notes, terms: e.terms, sentAt: iso(e.sentAt), acceptedAt: iso(e.acceptedAt), declinedAt: iso(e.declinedAt), convertedAt: iso(e.convertedAt),
    invoices: e.invoices, salesOrders: e.salesOrders,
    lines: e.lines.map(toDocumentLineDto),
  };
}

export const EstimateConversionDto = z
  .object({ estimate: EstimateDto, documentType: z.enum(['invoice', 'sales_order']), documentId: z.string(), documentNumber: z.string() })
  .openapi('EstimateConversion');

export const SalesOrderSummaryDto = z
  .object({
    id: z.string(), salesOrderNumber: z.string(), customer: Party, orderDate: z.string(), expectedShipmentDate: z.string().nullable(), reference: z.string().nullable(),
    status: z.string(), total: z.string(), version: z.number(),
  })
  .openapi('SalesOrderSummary');

export const SalesOrderDto = SalesOrderSummaryDto.extend({
  estimate: z.object({ id: z.string(), estimateNumber: z.string() }).nullable(),
  placeOfSupply: z.string(), supplyType: z.string(), gstTreatment: z.string(), customerGstin: z.string().nullable(), taxInclusive: z.boolean(),
  ...totals,
  invoicedStatus: z.enum(['not_invoiced', 'partially_invoiced', 'invoiced']),
  autoClosed: z.boolean(), notes: z.string().nullable(), terms: z.string().nullable(),
  confirmedAt: z.string().nullable(), closedAt: z.string().nullable(), voidedAt: z.string().nullable(), voidReason: z.string().nullable(),
  invoices: Linked('invoiceNumber'),
  lines: z.array(OrderLineDto),
}).openapi('SalesOrder');

export function toSalesOrderSummaryDto(s: SalesOrder & { customer: { id: string; displayName: string } }): z.output<typeof SalesOrderSummaryDto> {
  return {
    id: s.id, salesOrderNumber: s.salesOrderNumber, customer: s.customer, orderDate: fromDbDate(s.orderDate),
    expectedShipmentDate: s.expectedShipmentDate ? fromDbDate(s.expectedShipmentDate) : null, reference: s.reference, status: s.status, total: money(s.total), version: s.version,
  };
}

export function toSalesOrderDto({ order: s, quantities }: SalesOrderView): z.output<typeof SalesOrderDto> {
  const byLine = new Map(quantities.map((q) => [q.lineId, q]));
  return {
    ...toSalesOrderSummaryDto(s),
    estimate: s.estimate,
    placeOfSupply: s.placeOfSupply, supplyType: s.supplyType, gstTreatment: s.gstTreatment, customerGstin: s.customerGstin, taxInclusive: s.taxInclusive,
    ...totalsOf(s),
    invoicedStatus: billingProgress(quantities, 'invoiced'),
    autoClosed: s.autoClosed, notes: s.notes, terms: s.terms,
    confirmedAt: iso(s.confirmedAt), closedAt: iso(s.closedAt), voidedAt: iso(s.voidedAt), voidReason: s.voidReason,
    invoices: s.invoices,
    lines: s.lines.map((l) => toOrderLineDto(l, byLine.get(l.id))),
  };
}
