import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText, PositiveMoney, sortParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';
import { DocumentLineBody } from '../../shared/document-lines.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';

/** An invoice line, optionally billing a line of a confirmed sales order. */
export const InvoiceLineBody = DocumentLineBody.extend({
  salesOrderLineId: z.uuid().optional().nullable().openapi({ description: 'The sales order line this line bills (quantity is checked against what is left on the order)' }),
}).strict();

const invoiceFields = {
  customerId: z.uuid(),
  invoiceNumber: z.string().trim().regex(/^[A-Za-z0-9/_-]{1,40}$/, 'Invoice numbers use letters, digits, "/", "_" and "-" (max 40; GST allows up to 16 for e-invoices).').optional().openapi({ description: 'Leave empty to take the next number of the invoice series' }),
  invoiceDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  dueDate: IsoDate.optional(),
  paymentTermDays: z.number().int().min(0).max(3650).optional(),
  orderNumber: OptionalText(100),
  placeOfSupply: PlaceOfSupplySchema.optional(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  terms: OptionalText(5000),
  warehouseId: z.uuid().optional().nullable().openapi({ description: 'Warehouse the goods of tracked items leave from; empty = the primary warehouse at approval' }),
  lines: z.array(InvoiceLineBody).min(1).max(200),
};

export const InvoiceCreateBody = z.object(invoiceFields).strict();
export type InvoiceCreateInput = z.output<typeof InvoiceCreateBody>;

export const InvoiceUpdateBody = updateBodyOf(invoiceFields);
export type InvoiceUpdateInput = z.output<typeof InvoiceUpdateBody>;

export const VersionBody = z.object({ version: z.number().int().min(1) }).strict();
export const ReasonBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export const InvoiceListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'approved', 'sent', 'partially_paid', 'paid', 'void']).optional(),
  customerId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  overdue: z.enum(['true']).optional(),
  search: z.string().trim().max(50).optional(),
  sort: sortParam(['invoiceDate', 'dueDate', 'invoiceNumber', 'total'], '-invoiceDate'),
});

const Allocation = z.object({ invoiceId: z.uuid(), amount: PositiveMoney }).strict();

export const PaymentCreateBody = z
  .object({
    customerId: z.uuid(),
    paymentDate: IsoDate.optional(),
    amount: PositiveMoney,
    mode: z.enum(['cash', 'bank_transfer', 'cheque', 'upi', 'card', 'other']),
    depositAccountId: z.uuid().optional().openapi({ description: 'Bank, cash or other current asset account; defaults to Undeposited Funds' }),
    reference: OptionalText(100),
    notes: OptionalText(1000),
    allocations: z.array(Allocation).max(200).optional(),
  })
  .strict();

export const AllocationBody = z.object({ allocations: z.array(Allocation).min(1).max(200) }).strict();

export const PaymentListQuery = PageQuerySchema.extend({
  customerId: z.uuid().optional(),
  status: z.enum(['recorded', 'void']).optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
});
