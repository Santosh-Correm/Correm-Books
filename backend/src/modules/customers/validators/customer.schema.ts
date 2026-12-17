import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { Email, IsoDate, Money, OptionalText, Phone, sortParam } from '../../../common/validation/fields.js';
import { AddressBody, ContactPersonBody } from '../../../common/validation/party.js';
import { z } from '../../../openapi/zod.js';
import { GstinSchema, PanSchema, PlaceOfSupplySchema } from '../../gst/index.js';

export const GST_TREATMENTS = [
  'registered_business',
  'registered_composition',
  'unregistered_business',
  'consumer',
  'overseas',
  'special_economic_zone',
  'deemed_export',
] as const;

const fields = {
  customerType: z.enum(['business', 'individual']),
  displayName: z.string().trim().min(1).max(200),
  salutation: OptionalText(20),
  firstName: OptionalText(100),
  lastName: OptionalText(100),
  companyName: OptionalText(200),
  email: Email.optional().nullable(),
  phone: Phone.optional().nullable(),
  mobile: Phone.optional().nullable(),
  website: z.url().max(300).optional().nullable(),
  gstTreatment: z.enum(GST_TREATMENTS),
  gstin: GstinSchema.optional().nullable(),
  pan: PanSchema.optional().nullable(),
  placeOfSupply: PlaceOfSupplySchema.optional().nullable(),
  paymentTermDays: z.number().int().min(0).max(3650).optional().nullable(),
  creditLimit: Money.optional().nullable(),
  openingBalance: Money.optional().openapi({ description: 'Receivable carried over from before CORREM BOOKS; posted to the ledger.' }),
  openingBalanceDate: IsoDate.optional().nullable(),
  notes: OptionalText(5000),
  addresses: z.array(AddressBody).max(20).optional(),
  contactPersons: z.array(ContactPersonBody).max(50).optional(),
};

export const CustomerCreateBody = z.object(fields).strict();
export type CustomerCreateInput = z.output<typeof CustomerCreateBody>;

export const CustomerUpdateBody = z
  .object({ version: z.number().int().min(1), ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.optional()])) } as {
    version: z.ZodNumber;
  } & { [K in keyof typeof fields]: z.ZodOptional<(typeof fields)[K]> })
  .strict();
export type CustomerUpdateInput = z.output<typeof CustomerUpdateBody>;

export const CustomerListQuery = PageQuerySchema.extend({
  status: z.enum(['active', 'inactive']).optional(),
  gstTreatment: z.enum(GST_TREATMENTS).optional(),
  search: z.string().trim().max(100).optional(),
  sort: sortParam(['displayName', 'createdAt'], 'displayName'),
});

export const DuplicateCheckQuery = z.object({
  displayName: z.string().trim().max(200).optional(),
  gstin: z.string().trim().toUpperCase().max(15).optional(),
  pan: z.string().trim().toUpperCase().max(10).optional(),
  email: z.string().trim().max(254).optional(),
  excludeId: z.uuid().optional(),
});

export const StatusBody = z.object({ version: z.number().int().min(1), status: z.enum(['active', 'inactive']) }).strict();

export const StatementQuery = z.object({
  from: IsoDate,
  to: IsoDate,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(1000).default(500),
});

export const ImportBody = z
  .object({ rows: z.array(CustomerCreateBody).min(1).max(1000) })
  .strict()
  .openapi({ description: 'All rows are validated; the import is all-or-nothing.' });
