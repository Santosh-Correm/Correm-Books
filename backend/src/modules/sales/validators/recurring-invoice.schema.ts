import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';
import { DocumentLineBody } from '../../shared/document-lines.js';

const recurringFields = {
  profileName: z.string().trim().min(1).max(100).openapi({ description: 'Unique in the organisation (case does not matter)' }),
  customerId: z.uuid(),
  frequencyUnit: z.enum(['week', 'month', 'year']),
  frequencyInterval: z.number().int().min(1).max(99).optional().openapi({ description: 'Repeat every N units; defaults to 1' }),
  startDate: IsoDate.openapi({ description: 'Date of the first invoice: today or later' }),
  endDate: IsoDate.nullable().optional().openapi({ description: 'Last date an invoice may be dated; null = never expires' }),
  paymentTermDays: z.number().int().min(0).max(3650).nullable().optional().openapi({ description: "Payment terms of each invoice in days; null = the customer's own terms" }),
  autoApprove: z.boolean().optional().openapi({ description: 'Approve (post) each invoice as it is made instead of leaving a draft. Needs the approve permission.' }),
  orderNumber: OptionalText(100),
  placeOfSupply: PlaceOfSupplySchema.optional(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  terms: OptionalText(5000),
  lines: z.array(DocumentLineBody).min(1).max(200),
};

export const RecurringInvoiceCreateBody = z.object(recurringFields).strict();
export type RecurringInvoiceCreateInput = z.output<typeof RecurringInvoiceCreateBody>;
export const RecurringInvoiceUpdateBody = updateBodyOf(recurringFields);
export type RecurringInvoiceUpdateInput = z.output<typeof RecurringInvoiceUpdateBody>;

export const RecurringInvoiceListQuery = PageQuerySchema.extend({
  status: z.enum(['active', 'stopped', 'expired']).optional(),
  customerId: z.uuid().optional(),
  search: z.string().trim().max(100).optional().openapi({ description: 'Part of the profile name' }),
});

export const RecurringVersionBody = z.object({ version: z.number().int().min(1) }).strict();
