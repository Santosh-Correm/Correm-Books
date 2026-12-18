import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';
import { DocumentLineBody } from '../../shared/document-lines.js';
import { CHALLAN_TYPES } from '../domain/delivery-challan.js';

export const ChallanTypeSchema = z.enum(CHALLAN_TYPES).openapi({ description: 'Why the goods move: job work, supply on approval, supply of liquid gas, or others' });

const challanFields = {
  customerId: z.uuid(),
  challanNumber: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/_-]{1,40}$/, 'Challan numbers use letters, digits, "/", "_" and "-" (max 40).')
    .optional()
    .openapi({ description: 'Leave empty to take the next number of the delivery challan series' }),
  challanDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  challanType: ChallanTypeSchema,
  reference: OptionalText(100),
  placeOfSupply: PlaceOfSupplySchema.optional(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  terms: OptionalText(5000),
  lines: z.array(DocumentLineBody).min(1).max(200),
};

export const DeliveryChallanCreateBody = z.object(challanFields).strict();
export type DeliveryChallanCreateInput = z.output<typeof DeliveryChallanCreateBody>;
export const DeliveryChallanUpdateBody = updateBodyOf(challanFields);
export type DeliveryChallanUpdateInput = z.output<typeof DeliveryChallanUpdateBody>;

export const DeliveryChallanListQuery = PageQuerySchema.extend({
  status: z
    .enum(['draft', 'open', 'delivered', 'returned', 'void', 'invoiced'])
    .optional()
    .openapi({ description: '"invoiced": open or delivered challans with an invoice that is not void; "open" / "delivered" exclude those' }),
  challanType: ChallanTypeSchema.optional(),
  customerId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional(),
});

export const ChallanVersionBody = z.object({ version: z.number().int().min(1) }).strict();
export const ChallanVoidBody = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }).strict();
export const ChallanInvoiceBody = z.object({ invoiceDate: IsoDate.optional().openapi({ description: 'Defaults to today' }) }).strict();
