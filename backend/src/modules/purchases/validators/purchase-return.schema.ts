import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText, Quantity } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';

/** One bill line being returned: the quantity sent back (everything else comes from the bill line). */
export const PurchaseReturnLineBody = z
  .object({
    billLineId: z.uuid().openapi({ description: 'The bill line the goods came in on' }),
    quantity: Quantity.refine((v) => /[1-9]/.test(v), 'The return quantity must be more than zero.'),
  })
  .strict();

const purchaseReturnFields = {
  returnDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time); not before the bill date' }),
  reason: OptionalText(500).openapi({ description: 'Why the goods go back (damaged, wrong item …)' }),
  notes: OptionalText(2000),
  lines: z.array(PurchaseReturnLineBody).min(1).max(200),
};

export const PurchaseReturnCreateBody = z
  .object({ billId: z.uuid().openapi({ description: 'The approved bill the goods were billed on (its vendor is the return’s vendor)' }), ...purchaseReturnFields })
  .strict();
export type PurchaseReturnCreateInput = z.output<typeof PurchaseReturnCreateBody>;

/** The bill of a return cannot change: delete the draft and start from the other bill instead. */
export const PurchaseReturnUpdateBody = updateBodyOf(purchaseReturnFields);
export type PurchaseReturnUpdateInput = z.output<typeof PurchaseReturnUpdateBody>;

export const PurchaseReturnListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'returned', 'credited', 'void']).optional().openapi({ description: '"returned" = returned and not credited; "credited" = a vendor credit that is not void was made from it' }),
  vendorId: z.uuid().optional(),
  billId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional().openapi({ description: 'Return number or bill number' }),
});

export const ReturnableQuantitiesQuery = z.object({
  excludePurchaseReturnId: z.uuid().optional().openapi({ description: 'Leave this return’s own quantities out (when editing its draft)' }),
});

export const PurchaseReturnVersionBody = z.object({ version: z.number().int().min(1) }).strict();
export const PurchaseReturnVoidBody = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }).strict();
