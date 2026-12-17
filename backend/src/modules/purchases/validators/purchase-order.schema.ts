import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';
import { DocumentLineBody } from '../../shared/document-lines.js';

const purchaseOrderFields = {
  vendorId: z.uuid(),
  purchaseOrderNumber: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/_-]{1,40}$/, 'Purchase order numbers use letters, digits, "/", "_" and "-" (max 40).')
    .optional()
    .openapi({ description: 'Leave empty to take the next number of the series' }),
  orderDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  expectedDeliveryDate: IsoDate.optional().nullable(),
  reference: OptionalText(100),
  sourceOfSupply: PlaceOfSupplySchema.optional().openapi({ description: "State the supply comes from; defaults to the vendor's" }),
  reverseCharge: z.boolean().optional(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  lines: z.array(DocumentLineBody).min(1).max(200),
};
export const PurchaseOrderCreateBody = z.object(purchaseOrderFields).strict();
export type PurchaseOrderCreateInput = z.output<typeof PurchaseOrderCreateBody>;
export const PurchaseOrderUpdateBody = updateBodyOf(purchaseOrderFields);
export type PurchaseOrderUpdateInput = z.output<typeof PurchaseOrderUpdateBody>;

export const PurchaseOrderListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'issued', 'closed', 'void']).optional(),
  vendorId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional(),
});

export const PurchaseOrderBillBody = z
  .object({
    billNumber: z.string().trim().min(1).max(50).openapi({ description: "The vendor's invoice number" }),
    billDate: IsoDate.optional().openapi({ description: 'Defaults to today' }),
  })
  .strict();

export const PurchaseOrderVersionBody = z.object({ version: z.number().int().min(1) }).strict();
export const PurchaseOrderVoidBody = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }).strict();
