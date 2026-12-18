import { fromDbDate, money } from '../../../common/utils/db-values.js';
import { z } from '../../../openapi/zod.js';
import { DocumentLineDto, toDocumentLineDto } from '../../shared/document-line.dto.js';
import { displayStatus, isEditable, isInvoiced } from '../domain/delivery-challan.js';
import type { DeliveryChallanFull, DeliveryChallanRow } from '../repositories/delivery-challan.repository.js';

const Party = z.object({ id: z.string(), displayName: z.string() });
const iso = (d: Date | null) => d?.toISOString() ?? null;

export const DeliveryChallanSummaryDto = z
  .object({
    id: z.string(),
    challanNumber: z.string(),
    customer: Party,
    challanDate: z.string(),
    challanType: z.enum(['job_work', 'supply_on_approval', 'supply_of_liquid_gas', 'others']),
    reference: z.string().nullable(),
    status: z.enum(['draft', 'open', 'delivered', 'returned', 'void']).openapi({ description: 'Stored lifecycle status' }),
    invoiced: z.boolean().openapi({ description: 'A linked invoice exists and is not void (derived)' }),
    displayStatus: z.enum(['draft', 'open', 'delivered', 'returned', 'void', 'invoiced']).openapi({ description: 'Status to show: "invoiced" replaces open / delivered while invoiced' }),
    total: z.string(),
    version: z.number(),
  })
  .openapi('DeliveryChallanSummary');

export const DeliveryChallanDto = DeliveryChallanSummaryDto.extend({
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
  editable: z.boolean().openapi({ description: 'Draft, or open / delivered and not invoiced' }),
  invoice: z.object({ id: z.string(), invoiceNumber: z.string(), status: z.string() }).nullable().openapi({ description: 'The invoice this challan was converted into (also when that invoice is void)' }),
  issuedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  returnedAt: z.string().nullable(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  lines: z.array(DocumentLineDto),
}).openapi('DeliveryChallan');

export function toDeliveryChallanSummaryDto(c: DeliveryChallanRow): z.output<typeof DeliveryChallanSummaryDto> {
  const invoiced = isInvoiced(c.invoice);
  return {
    id: c.id,
    challanNumber: c.challanNumber,
    customer: c.customer,
    challanDate: fromDbDate(c.challanDate),
    challanType: c.challanType,
    reference: c.reference,
    status: c.status,
    invoiced,
    displayStatus: displayStatus(c.status, invoiced),
    total: money(c.total),
    version: c.version,
  };
}

export function toDeliveryChallanDto(c: DeliveryChallanFull): z.output<typeof DeliveryChallanDto> {
  const summary = toDeliveryChallanSummaryDto(c);
  return {
    ...summary,
    placeOfSupply: c.placeOfSupply,
    supplyType: c.supplyType,
    gstTreatment: c.gstTreatment,
    customerGstin: c.customerGstin,
    taxInclusive: c.taxInclusive,
    subTotal: money(c.subTotal),
    discountTotal: money(c.discountTotal),
    taxableTotal: money(c.taxableTotal),
    cgstTotal: money(c.cgstTotal),
    sgstTotal: money(c.sgstTotal),
    igstTotal: money(c.igstTotal),
    taxTotal: money(c.taxTotal),
    roundOff: money(c.roundOff),
    notes: c.notes,
    terms: c.terms,
    editable: isEditable(c.status, summary.invoiced),
    invoice: c.invoice,
    issuedAt: iso(c.issuedAt),
    deliveredAt: iso(c.deliveredAt),
    returnedAt: iso(c.returnedAt),
    voidedAt: iso(c.voidedAt),
    voidReason: c.voidReason,
    lines: c.lines.map(toDocumentLineDto),
  };
}
