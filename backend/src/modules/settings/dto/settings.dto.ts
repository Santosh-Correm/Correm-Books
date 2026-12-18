import { fromDbDateOrNull } from '../../../common/utils/db-values.js';
import type { NumberSeries, OrgSettings, PaymentTerm } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';

export const SettingsDto = z
  .object({
    legalName: z.string(),
    tradeName: z.string().nullable(),
    gstRegistered: z.boolean(),
    compositionScheme: z.boolean(),
    gstin: z.string().nullable(),
    pan: z.string().nullable(),
    stateCode: z.string().nullable(),
    addressLine1: z.string().nullable(),
    addressLine2: z.string().nullable(),
    city: z.string().nullable(),
    postalCode: z.string().nullable(),
    country: z.string(),
    email: z.string().nullable(),
    phone: z.string().nullable(),
    website: z.string().nullable(),
    baseCurrency: z.string(),
    fiscalYearStartMonth: z.number(),
    dateFormat: z.string(),
    numberLocale: z.string(),
    timezone: z.string(),
    pricesIncludeTax: z.boolean(),
    roundOffTotals: z.boolean(),
    inventoryEnabled: z.boolean(),
    eInvoicingEnabled: z.boolean(),
    gstFilingFrequency: z.enum(['monthly', 'quarterly']),
    defaultPaymentTermId: z.string().nullable(),
    invoiceNotes: z.string().nullable(),
    invoiceTerms: z.string().nullable(),
    lockDate: z.string().nullable(),
    version: z.number(),
    updatedAt: z.string(),
  })
  .openapi('OrganisationSettings');

export function toSettingsDto(s: OrgSettings): z.output<typeof SettingsDto> {
  const { organisationId: _o, createdAt: _c, lockDate, updatedAt, ...rest } = s;
  return { ...rest, lockDate: fromDbDateOrNull(lockDate), updatedAt: updatedAt.toISOString() };
}

export const NumberSeriesDto = z
  .object({ documentType: z.string(), prefix: z.string(), nextNumber: z.number(), padding: z.number(), preview: z.string() })
  .openapi('NumberSeries');

export function toNumberSeriesDto(s: NumberSeries): z.output<typeof NumberSeriesDto> {
  return {
    documentType: s.documentType,
    prefix: s.prefix,
    nextNumber: s.nextNumber,
    padding: s.padding,
    preview: `${s.prefix}${String(s.nextNumber).padStart(s.padding, '0')}`,
  };
}

export const PaymentTermDto = z.object({ id: z.string(), name: z.string(), days: z.number() }).openapi('PaymentTerm');
export const toPaymentTermDto = (t: PaymentTerm): z.output<typeof PaymentTermDto> => ({ id: t.id, name: t.name, days: t.days });

export const PreferencesDto = z.object({ theme: z.string(), preferences: z.record(z.string(), z.unknown()) }).openapi('UserPreferences');
