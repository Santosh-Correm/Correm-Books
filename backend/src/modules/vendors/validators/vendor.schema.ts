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

export const BankAccountBody = z
  .object({
    accountHolderName: z.string().trim().min(1).max(200),
    bankName: z.string().trim().min(1).max(200),
    ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC is 4 letters, a zero and 6 letters or digits.'),
    accountNumber: z.string().trim().regex(/^[0-9]{6,20}$/, 'Account number must be 6 to 20 digits.').optional().openapi({ description: 'Required for a new account; omit to keep the stored number (with keepAccountNumberOf).' }),
    keepAccountNumberOf: z.uuid().optional().openapi({ description: 'Id of an existing bank account whose stored number to keep.' }),
    isPrimary: z.boolean().default(false),
  })
  .strict()
  .refine((b) => (b.accountNumber === undefined) !== (b.keepAccountNumberOf === undefined), 'Give either accountNumber or keepAccountNumberOf.');
export type BankAccountInput = z.output<typeof BankAccountBody>;

const fields = {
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
  sourceOfSupply: PlaceOfSupplySchema.optional().nullable().openapi({ description: "Vendor's GST state" }),
  paymentTermDays: z.number().int().min(0).max(3650).optional().nullable(),
  openingBalance: Money.optional().openapi({ description: 'Payable carried over from before CORREM BOOKS; posted to the ledger.' }),
  openingBalanceDate: IsoDate.optional().nullable(),
  notes: OptionalText(5000),
  addresses: z.array(AddressBody).max(20).optional(),
  contactPersons: z.array(ContactPersonBody).max(50).optional(),
  bankAccounts: z.array(BankAccountBody).max(10).optional().openapi({ description: 'Account numbers are stored encrypted and returned masked.' }),
};

export const VendorCreateBody = z.object(fields).strict();
export type VendorCreateInput = z.output<typeof VendorCreateBody>;

export const VendorUpdateBody = z
  .object({ version: z.number().int().min(1), ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v.optional()])) } as {
    version: z.ZodNumber;
  } & { [K in keyof typeof fields]: z.ZodOptional<(typeof fields)[K]> })
  .strict();
export type VendorUpdateInput = z.output<typeof VendorUpdateBody>;

export const VendorListQuery = PageQuerySchema.extend({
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
  .object({ rows: z.array(VendorCreateBody).min(1).max(1000) })
  .strict()
  .openapi({ description: 'All rows are validated; the import is all-or-nothing.' });
