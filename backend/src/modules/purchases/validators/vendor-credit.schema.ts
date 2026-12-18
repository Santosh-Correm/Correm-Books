import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText, PositiveMoney } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';
import { DocumentLineBody } from '../../shared/document-lines.js';

const vendorCreditFields = {
  vendorId: z.uuid(),
  vendorCreditNumber: z.string().trim().regex(/^[A-Za-z0-9/_-]{1,40}$/, 'Vendor credit numbers use letters, digits, "/", "_" and "-" (max 40).').optional().openapi({ description: 'Leave empty to take the next number of the vendor credit series' }),
  vendorReference: OptionalText(50).openapi({ description: "The vendor's own credit note number" }),
  vendorCreditDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  billId: z.uuid().optional().nullable().openapi({ description: 'The bill being corrected (same vendor, approved)' }),
  reason: OptionalText(200),
  sourceOfSupply: PlaceOfSupplySchema.optional(),
  reverseCharge: z.boolean().optional(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  warehouseId: z.uuid().optional().nullable().openapi({ description: 'Warehouse the returned goods of tracked items leave from; empty = the primary warehouse at approval' }),
  lines: z.array(DocumentLineBody).min(1).max(200),
};

export const VendorCreditCreateBody = z.object(vendorCreditFields).strict();
export type VendorCreditCreateInput = z.output<typeof VendorCreditCreateBody>;

export const VendorCreditUpdateBody = updateBodyOf(vendorCreditFields);
export type VendorCreditUpdateInput = z.output<typeof VendorCreditUpdateBody>;

export const VendorCreditListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'open', 'closed', 'void']).optional(),
  vendorId: z.uuid().optional(),
  billId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional(),
});

export const VendorCreditApplyBody = z
  .object({
    appliedDate: IsoDate.optional().openapi({ description: 'Defaults to today; not before the vendor credit or the bill' }),
    applications: z.array(z.object({ billId: z.uuid(), amount: PositiveMoney }).strict()).min(1).max(200),
  })
  .strict();

export const VendorCreditRefundBody = z
  .object({
    refundDate: IsoDate.optional(),
    amount: PositiveMoney,
    mode: z.enum(['cash', 'bank_transfer', 'cheque', 'upi', 'card', 'other']),
    depositAccountId: z.uuid().openapi({ description: 'Bank or cash account the refund was received in' }),
    reference: OptionalText(100),
  })
  .strict();

export const SubIdParams = z.object({ id: z.uuid(), subId: z.uuid() });
