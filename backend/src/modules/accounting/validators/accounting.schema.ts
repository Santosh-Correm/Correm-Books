import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, Money, OptionalText } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';

export const SUBTYPES = [
  'cash', 'bank', 'accounts_receivable', 'other_current_asset', 'stock', 'fixed_asset', 'other_asset', 'accounts_payable',
  'other_current_liability', 'credit_card', 'long_term_liability', 'other_liability', 'equity', 'income', 'other_income',
  'cost_of_goods_sold', 'expense', 'other_expense',
] as const;
export const TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const;

const AccountCode = z.string().trim().regex(/^[A-Za-z0-9.-]{1,20}$/, 'Use up to 20 letters, digits, "." or "-".');

export const AccountListQuery = z.object({
  type: z.enum(TYPES).optional(),
  subtype: z.enum(SUBTYPES).optional(),
  active: z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true')),
  search: z.string().trim().max(100).optional(),
});

export const AccountCreateBody = z
  .object({
    name: z.string().trim().min(1).max(150),
    code: AccountCode.optional().nullable(),
    subtype: z.enum(SUBTYPES).openapi({ description: 'The account type follows from the subtype.' }),
    parentId: z.uuid().optional().nullable(),
    description: OptionalText(500),
  })
  .strict();

export const AccountUpdateBody = z
  .object({
    version: z.number().int().min(1),
    name: z.string().trim().min(1).max(150).optional(),
    code: AccountCode.optional().nullable(),
    subtype: z.enum(SUBTYPES).optional(),
    parentId: z.uuid().optional().nullable(),
    description: OptionalText(500),
    isActive: z.boolean().optional(),
  })
  .strict();

const JournalLineBody = z
  .object({
    accountId: z.uuid(),
    debit: Money.optional(),
    credit: Money.optional(),
    description: OptionalText(500),
    customerId: z.uuid().optional().nullable(),
    vendorId: z.uuid().optional().nullable(),
    taxComponent: z.enum(['cgst', 'sgst', 'igst', 'cess']).optional().nullable(),
  })
  .strict();

export const ManualJournalBody = z
  .object({
    date: IsoDate,
    reference: OptionalText(100),
    notes: OptionalText(1000),
    lines: z.array(JournalLineBody).min(2).max(500),
  })
  .strict();

export const ReverseJournalBody = z.object({ date: IsoDate, reason: z.string().trim().min(3).max(500) }).strict();

export const JournalListQuery = PageQuerySchema.extend({
  sourceType: z.string().max(50).optional(),
  sourceId: z.uuid().optional().openapi({ description: 'Entries of one source document (with sourceType)' }),
  sourceModule: z.string().max(50).optional(),
  accountId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
});
