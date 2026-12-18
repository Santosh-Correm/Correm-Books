import { Email, IsoDate, OptionalText, Phone } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { DOCUMENT_TYPES, THEMES } from '../constants/settings.constants.js';

const StateCode = z.string().regex(/^\d{2}$/, 'Use the two-digit GST state code.');

export const SettingsUpdateBody = z
  .object({
    version: z.number().int().min(1).openapi({ description: 'Version you are editing (optimistic concurrency).' }),
    legalName: z.string().trim().min(1).max(300).optional(),
    tradeName: OptionalText(300),
    gstRegistered: z.boolean().optional(),
    compositionScheme: z.boolean().optional(),
    gstin: z.string().trim().toUpperCase().length(15).optional().nullable(),
    pan: z.string().trim().toUpperCase().length(10).optional().nullable(),
    stateCode: StateCode.optional().nullable(),
    addressLine1: OptionalText(300),
    addressLine2: OptionalText(300),
    city: OptionalText(100),
    postalCode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Use a 6-digit PIN code.').optional().nullable(),
    email: Email.optional().nullable(),
    phone: Phone.optional().nullable(),
    website: z.url().max(300).optional().nullable(),
    fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
    dateFormat: z.enum(['DD/MM/YYYY', 'DD-MM-YYYY', 'YYYY-MM-DD', 'DD MMM YYYY']).optional(),
    numberLocale: z.enum(['en-IN']).optional().openapi({ description: 'Number grouping (Indian lakh/crore).' }),
    timezone: z.enum(['Asia/Kolkata']).optional(),
    pricesIncludeTax: z.boolean().optional(),
    roundOffTotals: z.boolean().optional(),
    inventoryEnabled: z.boolean().optional(),
    eInvoicingEnabled: z.boolean().optional().openapi({ description: 'The organisation issues e-invoices (IRN) for B2B supplies; IRN details are recorded by the user (no IRP connection).' }),
    gstFilingFrequency: z.enum(['monthly', 'quarterly']).optional().openapi({ description: 'GST return filing: monthly, or quarterly under the QRMP scheme.' }),
    defaultPaymentTermId: z.uuid().optional().nullable(),
    invoiceNotes: OptionalText(2000),
    invoiceTerms: OptionalText(5000),
  })
  .strict();
export type SettingsUpdateInput = z.output<typeof SettingsUpdateBody>;

export const LockDateBody = z
  .object({
    lockDate: IsoDate.nullable().openapi({ description: 'Close the books up to and including this date; null reopens them.' }),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const DocumentTypeParam = z.object({ documentType: z.enum(DOCUMENT_TYPES) });

export const NumberSeriesBody = z
  .object({
    prefix: z.string().regex(/^[A-Za-z0-9/_-]{0,20}$/, 'Prefix may contain letters, digits, "/", "_" and "-" (max 20).').optional(),
    nextNumber: z.number().int().min(1).max(999_999_999).optional(),
    padding: z.number().int().min(1).max(12).optional(),
  })
  .strict();

export const PaymentTermBody = z.object({ name: z.string().trim().min(1).max(100), days: z.number().int().min(0).max(3650) }).strict();

export const PreferencesBody = z
  .object({
    theme: z.enum(THEMES),
    preferences: z.record(z.string().max(100), z.union([z.string().max(500), z.number(), z.boolean(), z.null()])).refine((o) => Object.keys(o).length <= 100, 'At most 100 preferences.'),
  })
  .strict();
