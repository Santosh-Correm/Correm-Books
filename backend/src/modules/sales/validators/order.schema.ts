import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';
import { DocumentLineBody } from '../../shared/document-lines.js';

const DocNumber = (what: string) =>
  z.string().trim().regex(/^[A-Za-z0-9/_-]{1,40}$/, `${what} numbers use letters, digits, "/", "_" and "-" (max 40).`).optional().openapi({ description: 'Leave empty to take the next number of the series' });

const estimateFields = {
  customerId: z.uuid(),
  estimateNumber: DocNumber('Estimate'),
  estimateDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  expiryDate: IsoDate.optional().nullable(),
  reference: OptionalText(100),
  placeOfSupply: PlaceOfSupplySchema.optional(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  terms: OptionalText(5000),
  lines: z.array(DocumentLineBody).min(1).max(200),
};
export const EstimateCreateBody = z.object(estimateFields).strict();
export type EstimateCreateInput = z.output<typeof EstimateCreateBody>;
export const EstimateUpdateBody = updateBodyOf(estimateFields);
export type EstimateUpdateInput = z.output<typeof EstimateUpdateBody>;

export const EstimateListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'sent', 'accepted', 'declined', 'converted']).optional(),
  customerId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional(),
});

export const EstimateConvertBody = z
  .object({
    to: z.enum(['invoice', 'sales_order']),
    date: IsoDate.optional().openapi({ description: 'Date of the new invoice / order; defaults to today' }),
  })
  .strict();

const salesOrderFields = {
  customerId: z.uuid(),
  salesOrderNumber: DocNumber('Sales order'),
  orderDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  expectedShipmentDate: IsoDate.optional().nullable(),
  reference: OptionalText(100).openapi({ description: "The customer's purchase order number" }),
  placeOfSupply: PlaceOfSupplySchema.optional(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  terms: OptionalText(5000),
  lines: z.array(DocumentLineBody).min(1).max(200),
};
export const SalesOrderCreateBody = z.object(salesOrderFields).strict();
export type SalesOrderCreateInput = z.output<typeof SalesOrderCreateBody>;
export const SalesOrderUpdateBody = updateBodyOf(salesOrderFields);
export type SalesOrderUpdateInput = z.output<typeof SalesOrderUpdateBody>;

export const SalesOrderListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'confirmed', 'closed', 'void']).optional(),
  customerId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional(),
});

export const OrderInvoiceBody = z.object({ invoiceDate: IsoDate.optional().openapi({ description: 'Defaults to today' }) }).strict();

export const OrderVersionBody = z.object({ version: z.number().int().min(1) }).strict();
export const OrderVoidBody = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }).strict();
