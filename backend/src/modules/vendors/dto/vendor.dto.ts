import { fromDbDateOrNull, money } from '../../../common/utils/db-values.js';
import { AddressDto, ContactPersonDto } from '../../../common/validation/party.js';
import type { Vendor } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import type { VendorFull } from '../repositories/vendor.repository.js';

const base = {
  id: z.string(),
  displayName: z.string(),
  companyName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  gstTreatment: z.string(),
  gstin: z.string().nullable(),
  sourceOfSupply: z.string().nullable(),
  status: z.string(),
  payable: z.string().openapi({ description: 'Outstanding payable from the ledger; negative = vendor credit' }),
  version: z.number(),
};

export const VendorSummaryDto = z.object(base).openapi('VendorSummary');

export const VendorDto = z
  .object({
    ...base,
    salutation: z.string().nullable(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    mobile: z.string().nullable(),
    website: z.string().nullable(),
    pan: z.string().nullable(),
    paymentTermDays: z.number().nullable(),
    bankAccounts: z.array(z.object({ id: z.string(), accountHolderName: z.string(), bankName: z.string(), ifsc: z.string(), accountNumberMasked: z.string(), isPrimary: z.boolean() })),
    openingBalance: z.string(),
    openingBalanceDate: z.string().nullable(),
    currency: z.string(),
    notes: z.string().nullable(),
    addresses: z.array(AddressDto),
    contactPersons: z.array(ContactPersonDto),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Vendor');

export function toVendorSummaryDto(c: Vendor, payable: string): z.output<typeof VendorSummaryDto> {
  return {
    id: c.id,
    displayName: c.displayName,
    companyName: c.companyName,
    email: c.email,
    phone: c.phone,
    gstTreatment: c.gstTreatment,
    gstin: c.gstin,
    sourceOfSupply: c.sourceOfSupply,
    status: c.status,
    payable,
    version: c.version,
  };
}

export function toVendorDto(c: VendorFull, payable: string): z.output<typeof VendorDto> {
  return {
    ...toVendorSummaryDto(c, payable),
    salutation: c.salutation,
    firstName: c.firstName,
    lastName: c.lastName,
    mobile: c.mobile,
    website: c.website,
    pan: c.pan,
    paymentTermDays: c.paymentTermDays,
    bankAccounts: c.bankAccounts.map((b) => ({ id: b.id, accountHolderName: b.accountHolderName, bankName: b.bankName, ifsc: b.ifsc, accountNumberMasked: `XXXXXX${b.accountNumberLast4}`, isPrimary: b.isPrimary })),
    openingBalance: money(c.openingBalance),
    openingBalanceDate: fromDbDateOrNull(c.openingBalanceDate),
    currency: c.currency,
    notes: c.notes,
    addresses: c.addresses.map(({ organisationId: _o, vendorId: _c, ...a }) => a),
    contactPersons: c.contactPersons.map(({ organisationId: _o, vendorId: _c, ...p }) => p),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export const StatementDto = z
  .object({
    vendor: z.object({ id: z.string(), displayName: z.string(), gstin: z.string().nullable() }),
    from: z.string(),
    to: z.string(),
    openingBalance: z.string(),
    closingBalance: z.string(),
    total: z.number(),
    transactions: z.array(
      z.object({
        date: z.string(),
        type: z.string(),
        documentId: z.string().nullable(),
        documentNumber: z.string().nullable(),
        description: z.string().nullable(),
        debit: z.string(),
        credit: z.string(),
        balance: z.string(),
        journalEntryId: z.string(),
      }),
    ),
  })
  .openapi('VendorStatement');

export { toCsv } from '../../../common/utils/csv.js';
