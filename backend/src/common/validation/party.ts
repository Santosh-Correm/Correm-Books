import { z } from '../../openapi/zod.js';
import { Email, OptionalText, Phone } from './fields.js';

/** Address and contact-person shapes shared by customers and vendors. */
export const AddressBody = z
  .object({
    kind: z.enum(['billing', 'shipping']),
    attention: OptionalText(100),
    line1: z.string().trim().min(1).max(300),
    line2: OptionalText(300),
    city: OptionalText(100),
    stateCode: z.string().regex(/^\d{2}$/, 'Use the two-digit GST state code.').optional().nullable(),
    postalCode: z.string().trim().regex(/^[A-Za-z0-9 -]{3,12}$/, 'Use a valid postal code.').optional().nullable(),
    country: z.string().regex(/^[A-Z]{2}$/, 'Use a two-letter country code.').default('IN'),
    phone: Phone.optional().nullable(),
    isDefault: z.boolean().default(false),
  })
  .strict();
export type AddressInput = z.output<typeof AddressBody>;

export const ContactPersonBody = z
  .object({
    salutation: OptionalText(20),
    firstName: z.string().trim().min(1).max(100),
    lastName: OptionalText(100),
    email: Email.optional().nullable(),
    phone: Phone.optional().nullable(),
    mobile: Phone.optional().nullable(),
    designation: OptionalText(100),
    department: OptionalText(100),
    isPrimary: z.boolean().default(false),
  })
  .strict();
export type ContactPersonInput = z.output<typeof ContactPersonBody>;

export const AddressDto = AddressBody.extend({ id: z.string() }).openapi('Address');
export const ContactPersonDto = ContactPersonBody.extend({ id: z.string() }).openapi('ContactPerson');

/** At most one default address per kind and one primary contact. */
export function partyListProblems(addresses: readonly AddressInput[], contacts: readonly ContactPersonInput[]): string[] {
  const problems: string[] = [];
  for (const kind of ['billing', 'shipping'] as const) {
    if (addresses.filter((a) => a.kind === kind && a.isDefault).length > 1) problems.push(`Only one ${kind} address can be the default.`);
  }
  if (contacts.filter((c) => c.isPrimary).length > 1) problems.push('Only one contact person can be primary.');
  return problems;
}
