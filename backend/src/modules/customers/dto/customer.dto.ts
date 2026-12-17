import { fromDbDateOrNull, money, moneyOrNull } from '../../../common/utils/db-values.js';
import { AddressDto, ContactPersonDto } from '../../../common/validation/party.js';
import type { Customer } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import type { CustomerFull } from '../repositories/customer.repository.js';

const base = {
  id: z.string(),
  customerType: z.string(),
  displayName: z.string(),
  companyName: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  gstTreatment: z.string(),
  gstin: z.string().nullable(),
  placeOfSupply: z.string().nullable(),
  status: z.string(),
  receivable: z.string().openapi({ description: 'Outstanding receivable from the ledger; negative = customer credit' }),
  version: z.number(),
};

export const CustomerSummaryDto = z.object(base).openapi('CustomerSummary');

export const CustomerDto = z
  .object({
    ...base,
    salutation: z.string().nullable(),
    firstName: z.string().nullable(),
    lastName: z.string().nullable(),
    mobile: z.string().nullable(),
    website: z.string().nullable(),
    pan: z.string().nullable(),
    paymentTermDays: z.number().nullable(),
    creditLimit: z.string().nullable(),
    openingBalance: z.string(),
    openingBalanceDate: z.string().nullable(),
    currency: z.string(),
    notes: z.string().nullable(),
    addresses: z.array(AddressDto),
    contactPersons: z.array(ContactPersonDto),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Customer');

export function toCustomerSummaryDto(c: Customer, receivable: string): z.output<typeof CustomerSummaryDto> {
  return {
    id: c.id,
    customerType: c.customerType,
    displayName: c.displayName,
    companyName: c.companyName,
    email: c.email,
    phone: c.phone,
    gstTreatment: c.gstTreatment,
    gstin: c.gstin,
    placeOfSupply: c.placeOfSupply,
    status: c.status,
    receivable,
    version: c.version,
  };
}

export function toCustomerDto(c: CustomerFull, receivable: string): z.output<typeof CustomerDto> {
  return {
    ...toCustomerSummaryDto(c, receivable),
    salutation: c.salutation,
    firstName: c.firstName,
    lastName: c.lastName,
    mobile: c.mobile,
    website: c.website,
    pan: c.pan,
    paymentTermDays: c.paymentTermDays,
    creditLimit: moneyOrNull(c.creditLimit),
    openingBalance: money(c.openingBalance),
    openingBalanceDate: fromDbDateOrNull(c.openingBalanceDate),
    currency: c.currency,
    notes: c.notes,
    addresses: c.addresses.map(({ organisationId: _o, customerId: _c, ...a }) => a),
    contactPersons: c.contactPersons.map(({ organisationId: _o, customerId: _c, ...p }) => p),
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
  };
}

export const StatementDto = z
  .object({
    customer: z.object({ id: z.string(), displayName: z.string(), gstin: z.string().nullable() }),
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
  .openapi('CustomerStatement');

export { toCsv } from '../../../common/utils/csv.js';
