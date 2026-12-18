import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';
import { DocumentLineBody } from '../../shared/document-lines.js';

const recurringBillFields = {
  profileName: z.string().trim().min(1).max(100).openapi({ description: 'Unique per organisation (case does not matter)' }),
  vendorId: z.uuid(),
  frequencyUnit: z.enum(['week', 'month', 'year']),
  frequencyInterval: z.number().int().min(1).max(99).optional().openapi({ description: 'Repeat every N units; defaults to 1' }),
  startDate: IsoDate.optional().openapi({ description: 'Date of the first bill; today or later (defaults to today, India time)' }),
  endDate: IsoDate.optional().nullable().openapi({ description: 'Last date a bill may be dated; null = never expires' }),
  paymentTermDays: z.number().int().min(0).max(3650).optional().nullable().openapi({ description: "Payment terms of each bill in days; null = the vendor's terms" }),
  autoApprove: z
    .boolean()
    .optional()
    .openapi({
      description:
        'true: each bill is approved (posted) as it is created, an open bill as in Zoho Books; false: each bill is left as a draft. Setting true needs purchases:approve. When left out on create: true if the user has purchases:approve, otherwise false; on edit: unchanged.',
    }),
  orderNumber: OptionalText(100),
  sourceOfSupply: PlaceOfSupplySchema.optional().openapi({ description: "State the supply comes from; defaults to the vendor's" }),
  reverseCharge: z.boolean().optional(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  lines: z.array(DocumentLineBody).min(1).max(200),
};

export const RecurringBillCreateBody = z.object(recurringBillFields).strict();
export type RecurringBillCreateInput = z.output<typeof RecurringBillCreateBody>;

export const RecurringBillUpdateBody = updateBodyOf(recurringBillFields);
export type RecurringBillUpdateInput = z.output<typeof RecurringBillUpdateBody>;

export const RecurringBillListQuery = PageQuerySchema.extend({
  status: z.enum(['active', 'stopped', 'expired']).optional(),
  vendorId: z.uuid().optional(),
  search: z.string().trim().max(100).optional().openapi({ description: 'Profile name or number' }),
});

export const RecurringBillVersionBody = z.object({ version: z.number().int().min(1) }).strict();
