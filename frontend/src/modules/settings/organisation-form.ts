import { z } from 'zod';
import type { components, paths } from '@/api/schema';

export type OrganisationSettings = components['schemas']['OrganisationSettings'];
type SettingsBody = NonNullable<paths['/api/v1/settings/organisation']['put']['requestBody']>['content']['application/json'];

export const DATE_FORMATS = ['DD/MM/YYYY', 'DD-MM-YYYY', 'YYYY-MM-DD', 'DD MMM YYYY'] as const;
export const NUMBER_LOCALES = [{ value: 'en-IN', label: 'Indian (12,34,56,789.00)' }] as const;
export const TIMEZONES = [{ value: 'Asia/Kolkata', label: 'India Standard Time (Asia/Kolkata, UTC+05:30)' }] as const;

export const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const opt = (max: number) => z.string().trim().max(max, `At most ${String(max)} characters`);

/** Mirrors the PUT /settings/organisation body and the backend's GST consistency rules. */
export const organisationSchema = z
  .object({
    legalName: z.string().trim().min(1, 'Enter the legal name').max(300, 'At most 300 characters'),
    tradeName: opt(300),
    gstRegistered: z.boolean(),
    compositionScheme: z.boolean(),
    eInvoicingEnabled: z.boolean(),
    gstFilingFrequency: z.enum(['monthly', 'quarterly']),
    gstin: z.string().trim().toUpperCase(),
    pan: z.string().trim().toUpperCase().regex(/^$|^[A-Z]{5}[0-9]{4}[A-Z]$/, 'PAN is 5 letters, 4 digits and a letter'),
    stateCode: z.string(),
    addressLine1: opt(300),
    addressLine2: opt(300),
    city: opt(100),
    postalCode: z.string().trim().regex(/^$|^[1-9][0-9]{5}$/, 'A PIN code has 6 digits and does not start with 0'),
    email: z.union([z.literal(''), z.email('Enter a valid email').max(254)]),
    phone: z.string().trim().regex(/^$|^[+0-9 ()-]{6,20}$/, 'Use 6–20 digits, spaces, +, ( ) or -'),
    website: z.union([z.literal(''), z.url('Enter a full web address, e.g. https://example.com').max(300)]),
    fiscalYearStartMonth: z.string().regex(/^(?:[1-9]|1[0-2])$/, 'Choose a month'),
    dateFormat: z.enum(DATE_FORMATS, 'Choose a date format'),
    numberLocale: z.literal('en-IN'),
    timezone: z.literal('Asia/Kolkata'),
    pricesIncludeTax: z.boolean(),
    roundOffTotals: z.boolean(),
    inventoryEnabled: z.boolean(),
    defaultPaymentTermId: z.string(),
    invoiceNotes: opt(2000),
    invoiceTerms: opt(5000),
  })
  .superRefine((v, ctx) => {
    if (v.gstin && !GSTIN_FORMAT.test(v.gstin)) ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'A GSTIN has 15 characters, e.g. 27AAPFU0939F1ZV' });
    if (v.gstin && GSTIN_FORMAT.test(v.gstin)) {
      if (v.stateCode && v.stateCode !== v.gstin.slice(0, 2)) ctx.addIssue({ code: 'custom', path: ['stateCode'], message: 'The state must match the GSTIN (its first two digits)' });
      if (v.pan && v.pan !== v.gstin.slice(2, 12)) ctx.addIssue({ code: 'custom', path: ['pan'], message: 'The PAN must match the PAN inside the GSTIN' });
    }
    if (v.gstRegistered && !v.gstin) ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'A GST-registered business needs its GSTIN' });
    if (v.gstRegistered && !v.stateCode) ctx.addIssue({ code: 'custom', path: ['stateCode'], message: 'A GST-registered business needs its state' });
    if (v.compositionScheme && !v.gstRegistered) ctx.addIssue({ code: 'custom', path: ['compositionScheme'], message: 'The composition scheme applies only to registered businesses' });
    if (v.eInvoicingEnabled && (!v.gstRegistered || v.compositionScheme)) {
      ctx.addIssue({ code: 'custom', path: ['eInvoicingEnabled'], message: 'e-Invoicing applies only to businesses registered under the regular GST scheme' });
    }
  });

export type OrganisationFormValues = z.infer<typeof organisationSchema>;

const ns = (v: string | null | undefined) => v ?? '';

export function settingsToForm(s: OrganisationSettings): OrganisationFormValues {
  return {
    legalName: s.legalName,
    tradeName: ns(s.tradeName),
    gstRegistered: s.gstRegistered,
    compositionScheme: s.compositionScheme,
    eInvoicingEnabled: s.eInvoicingEnabled,
    gstFilingFrequency: s.gstFilingFrequency,
    gstin: ns(s.gstin),
    pan: ns(s.pan),
    stateCode: ns(s.stateCode),
    addressLine1: ns(s.addressLine1),
    addressLine2: ns(s.addressLine2),
    city: ns(s.city),
    postalCode: ns(s.postalCode),
    email: ns(s.email),
    phone: ns(s.phone),
    website: ns(s.website),
    fiscalYearStartMonth: String(s.fiscalYearStartMonth),
    dateFormat: (DATE_FORMATS as readonly string[]).includes(s.dateFormat) ? (s.dateFormat as OrganisationFormValues['dateFormat']) : 'DD/MM/YYYY',
    numberLocale: 'en-IN',
    timezone: 'Asia/Kolkata',
    pricesIncludeTax: s.pricesIncludeTax,
    roundOffTotals: s.roundOffTotals,
    inventoryEnabled: s.inventoryEnabled,
    defaultPaymentTermId: ns(s.defaultPaymentTermId),
    invoiceNotes: ns(s.invoiceNotes),
    invoiceTerms: ns(s.invoiceTerms),
  };
}

const orNull = (v: string) => (v === '' ? null : v);

/** The PUT body: only fields the endpoint accepts, empty text as null, with the version being edited. */
export function formToBody(v: OrganisationFormValues, version: number): SettingsBody {
  return {
    version,
    legalName: v.legalName,
    tradeName: orNull(v.tradeName),
    gstRegistered: v.gstRegistered,
    compositionScheme: v.compositionScheme,
    eInvoicingEnabled: v.eInvoicingEnabled,
    gstFilingFrequency: v.gstFilingFrequency,
    gstin: orNull(v.gstin),
    pan: orNull(v.pan),
    stateCode: orNull(v.stateCode),
    addressLine1: orNull(v.addressLine1),
    addressLine2: orNull(v.addressLine2),
    city: orNull(v.city),
    postalCode: orNull(v.postalCode),
    email: orNull(v.email),
    phone: orNull(v.phone),
    website: orNull(v.website),
    fiscalYearStartMonth: Number(v.fiscalYearStartMonth),
    dateFormat: v.dateFormat,
    numberLocale: v.numberLocale,
    timezone: v.timezone,
    pricesIncludeTax: v.pricesIncludeTax,
    roundOffTotals: v.roundOffTotals,
    inventoryEnabled: v.inventoryEnabled,
    defaultPaymentTermId: orNull(v.defaultPaymentTermId),
    invoiceNotes: orNull(v.invoiceNotes),
    invoiceTerms: orNull(v.invoiceTerms),
  };
}
