import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText, PositiveMoney, sortParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';
import { DocumentLineBody } from '../../shared/document-lines.js';

const billFields = {
  vendorId: z.uuid(),
  billNumber: z.string().trim().min(1).max(50).openapi({ description: "The vendor's own invoice number (unique per vendor)" }),
  billDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  dueDate: IsoDate.optional(),
  paymentTermDays: z.number().int().min(0).max(3650).optional(),
  orderNumber: OptionalText(100),
  sourceOfSupply: PlaceOfSupplySchema.optional().openapi({ description: "State the supply comes from; defaults to the vendor's" }),
  reverseCharge: z.boolean().optional().openapi({ description: 'Tax is payable by your organisation (reverse charge), not charged by the vendor' }),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  lines: z.array(DocumentLineBody).min(1).max(200),
};

export const BillCreateBody = z.object(billFields).strict();
export type BillCreateInput = z.output<typeof BillCreateBody>;

export const BillUpdateBody = z
  .object({ version: z.number().int().min(1), ...Object.fromEntries(Object.entries(billFields).map(([k, v]) => [k, v.optional()])) } as {
    version: z.ZodNumber;
  } & { [K in keyof typeof billFields]: z.ZodOptional<(typeof billFields)[K]> })
  .strict();
export type BillUpdateInput = z.output<typeof BillUpdateBody>;

export const VersionBody = z.object({ version: z.number().int().min(1) }).strict();
export const ReasonBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export const BillListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'open', 'partially_paid', 'paid', 'void']).optional(),
  vendorId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  overdue: z.enum(['true']).optional(),
  search: z.string().trim().max(50).optional(),
  sort: sortParam(['billDate', 'dueDate', 'billNumber', 'total'], '-billDate'),
});

const Allocation = z.object({ billId: z.uuid(), amount: PositiveMoney }).strict();

export const VendorPaymentCreateBody = z
  .object({
    vendorId: z.uuid(),
    paymentDate: IsoDate.optional(),
    amount: PositiveMoney,
    mode: z.enum(['cash', 'bank_transfer', 'cheque', 'upi', 'card', 'other']),
    paidThroughAccountId: z.uuid().openapi({ description: 'Bank, cash, credit card or other current asset account the money was paid from' }),
    reference: OptionalText(100),
    notes: OptionalText(1000),
    allocations: z.array(Allocation).max(200).optional(),
  })
  .strict();

export const VendorAllocationBody = z.object({ allocations: z.array(Allocation).min(1).max(200) }).strict();

export const VendorPaymentListQuery = PageQuerySchema.extend({
  vendorId: z.uuid().optional(),
  status: z.enum(['recorded', 'void']).optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
});
