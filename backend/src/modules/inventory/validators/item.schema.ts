import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { OptionalText, UnitRate, Quantity, sortParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';

/** HSN (goods: 4, 6 or 8 digits) or SAC (services: 6 digits starting 99). */
const HsnSac = z.string().trim().regex(/^[0-9]{4}([0-9]{2}){0,2}$/, 'HSN/SAC must be 4, 6 or 8 digits.');

const fields = {
  itemType: z.enum(['goods', 'service']),
  name: z.string().trim().min(1).max(200),
  sku: z.string().trim().regex(/^[A-Za-z0-9._/-]{1,50}$/, 'SKU may contain letters, digits, ".", "_", "/" and "-" (max 50).').optional().nullable(),
  unit: z.string().trim().max(20).optional().nullable(),
  hsnSac: HsnSac.optional().nullable(),
  description: OptionalText(2000),
  sellable: z.boolean().optional(),
  sellingPrice: UnitRate.optional().nullable(),
  salesAccountId: z.uuid().optional().nullable(),
  purchasable: z.boolean().optional(),
  purchasePrice: UnitRate.optional().nullable(),
  purchaseAccountId: z.uuid().optional().nullable(),
  taxRateId: z.uuid().optional().nullable(),
  trackInventory: z.boolean().optional(),
  reorderLevel: Quantity.optional().nullable(),
};

export const ItemCreateBody = z.object(fields).strict();
export type ItemCreateInput = z.output<typeof ItemCreateBody>;

export const ItemUpdateBody = z
  .object({ version: z.number().int().min(1), ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.optional()])) } as {
    version: z.ZodNumber;
  } & { [K in keyof typeof fields]: z.ZodOptional<(typeof fields)[K]> })
  .strict();
export type ItemUpdateInput = z.output<typeof ItemUpdateBody>;

const bool = z.enum(['true', 'false']).optional().transform((v) => (v === undefined ? undefined : v === 'true'));

export const ItemListQuery = PageQuerySchema.extend({
  status: z.enum(['active', 'inactive']).optional(),
  itemType: z.enum(['goods', 'service']).optional(),
  sellable: bool,
  purchasable: bool,
  search: z.string().trim().max(100).optional(),
  sort: sortParam(['name', 'createdAt'], 'name'),
});

export const ItemStatusBody = z.object({ version: z.number().int().min(1), status: z.enum(['active', 'inactive']) }).strict();
