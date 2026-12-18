import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText, PositiveMoney } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';
import { DocumentLineBody } from '../../shared/document-lines.js';

const creditNoteFields = {
  customerId: z.uuid(),
  creditNoteNumber: z.string().trim().regex(/^[A-Za-z0-9/_-]{1,40}$/, 'Credit note numbers use letters, digits, "/", "_" and "-" (max 40).').optional().openapi({ description: 'Leave empty to take the next number of the credit note series' }),
  creditNoteDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  invoiceId: z.uuid().optional().nullable().openapi({ description: 'The invoice being corrected (same customer, approved)' }),
  reason: OptionalText(200),
  placeOfSupply: PlaceOfSupplySchema.optional(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  warehouseId: z.uuid().optional().nullable().openapi({ description: 'Warehouse returned goods of tracked items go back into; empty = the primary warehouse at approval' }),
  lines: z.array(DocumentLineBody).min(1).max(200),
};

export const CreditNoteCreateBody = z.object(creditNoteFields).strict();
export type CreditNoteCreateInput = z.output<typeof CreditNoteCreateBody>;

export const CreditNoteUpdateBody = updateBodyOf(creditNoteFields);
export type CreditNoteUpdateInput = z.output<typeof CreditNoteUpdateBody>;

export const CreditNoteListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'open', 'closed', 'void']).optional(),
  customerId: z.uuid().optional(),
  invoiceId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional(),
});

export const CreditApplyBody = z
  .object({
    appliedDate: IsoDate.optional().openapi({ description: 'Defaults to today; not before the credit note or the invoice' }),
    applications: z.array(z.object({ invoiceId: z.uuid(), amount: PositiveMoney }).strict()).min(1).max(200),
  })
  .strict();

export const CreditRefundBody = z
  .object({
    refundDate: IsoDate.optional(),
    amount: PositiveMoney,
    mode: z.enum(['cash', 'bank_transfer', 'cheque', 'upi', 'card', 'other']),
    paidFromAccountId: z.uuid().openapi({ description: 'Bank or cash account the refund is paid from' }),
    reference: OptionalText(100),
  })
  .strict();

export const SubIdParams = z.object({ id: z.uuid(), subId: z.uuid() });
