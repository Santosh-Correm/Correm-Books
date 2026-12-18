import { z } from 'zod';
import { dec, toAmount } from '@/utils/money';
import { FOREIGN_STATE_CODE, NEEDS_GSTIN, NO_GSTIN, type Party, type PartyAddress, type PartyBody, type PartyKind } from './types';

const opt = (max: number) => z.string().trim().max(max, `At most ${String(max)} characters`);
const phone = z.string().trim().regex(/^$|^[+0-9 ()-]{6,20}$/, 'Use a valid phone number');
const money = z.string().trim().regex(/^$|^(0|[1-9]\d{0,14})(\.\d{1,2})?$/, 'Use an amount with up to 2 decimals');
export const GSTIN_FORMAT = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAN_FORMAT = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

const address = z
  .object({
    attention: opt(100),
    line1: opt(300),
    line2: opt(300),
    city: opt(100),
    stateCode: z.string(),
    postalCode: z.string().trim().regex(/^$|^[A-Za-z0-9 -]{3,12}$/, 'Use a valid PIN or postal code'),
    country: z.string().regex(/^[A-Z]{2}$/),
    phone,
  })
  .superRefine((a, ctx) => {
    const touched = a.attention || a.line2 || a.city || a.stateCode || a.postalCode || a.phone;
    if (touched && !a.line1) ctx.addIssue({ code: 'custom', path: ['line1'], message: 'Enter the street address' });
  });

const contact = z.object({
  id: z.string().optional(),
  salutation: opt(20),
  firstName: z.string().trim().min(1, 'Enter a first name').max(100),
  lastName: opt(100),
  email: z.union([z.literal(''), z.email('Enter a valid email')]),
  phone,
  mobile: phone,
  designation: opt(100),
  department: opt(100),
  isPrimary: z.boolean(),
});

const bank = z
  .object({
    id: z.string().optional(),
    accountHolderName: z.string().trim().min(1, 'Enter the account holder').max(200),
    bankName: z.string().trim().min(1, 'Enter the bank').max(200),
    ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC is 4 letters, 0, then 6 letters or digits'),
    accountNumber: z.string().trim().regex(/^$|^[0-9]{6,20}$/, 'Account number is 6–20 digits'),
    accountNumberMasked: z.string().optional(),
    isPrimary: z.boolean(),
  })
  .superRefine((b, ctx) => {
    if (!b.id && !b.accountNumber) ctx.addIssue({ code: 'custom', path: ['accountNumber'], message: 'Enter the account number' });
  });

export const partyFormSchema = z
  .object({
    customerType: z.enum(['business', 'individual']),
    salutation: opt(20),
    firstName: opt(100),
    lastName: opt(100),
    companyName: opt(200),
    displayName: z.string().trim().min(1, 'Enter the display name').max(200),
    email: z.union([z.literal(''), z.email('Enter a valid email').max(254)]),
    phone,
    mobile: phone,
    website: z.union([z.literal(''), z.url('Enter a full web address, e.g. https://example.com').max(300)]),
    gstTreatment: z.string().min(1, 'Choose the GST treatment'),
    gstin: z.string().trim().toUpperCase(),
    pan: z.string().trim().toUpperCase().regex(/^$|^[A-Z]{3}[ABCFGHJLPT][A-Z][0-9]{4}[A-Z]$/, 'PAN must be 5 letters, 4 digits and a letter (the 4th letter is the holder type).'),
    state: z.string(),
    paymentTermDays: z.string().regex(/^$|^\d{1,4}$/, 'Enter days (0–3650)').refine((v) => v === '' || Number(v) <= 3650, 'At most 3650 days'),
    creditLimit: money,
    openingBalance: money,
    openingBalanceDate: z.string(),
    notes: opt(5000),
    billing: address,
    shipping: address,
    contacts: z.array(contact).max(50),
    bankAccounts: z.array(bank).max(10),
  })
  .superRefine((v, ctx) => {
    // The same consistency rules the backend enforces (gst-treatment.ts), shown before saving.
    if (NEEDS_GSTIN.has(v.gstTreatment) && !v.gstin) ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'A GSTIN is required for this GST treatment' });
    if (NO_GSTIN.has(v.gstTreatment) && v.gstin) ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'This GST treatment does not take a GSTIN' });
    if (v.gstin && !GSTIN_FORMAT.test(v.gstin)) ctx.addIssue({ code: 'custom', path: ['gstin'], message: 'A GSTIN has 15 characters, e.g. 27AAPFU0939F1ZV' });
    if (v.gstin && GSTIN_FORMAT.test(v.gstin)) {
      if (v.pan && v.pan !== v.gstin.slice(2, 12)) ctx.addIssue({ code: 'custom', path: ['pan'], message: 'The PAN must match the PAN inside the GSTIN' });
      if (v.state && v.gstTreatment !== 'special_economic_zone' && v.state !== v.gstin.slice(0, 2)) ctx.addIssue({ code: 'custom', path: ['state'], message: 'The state must match the GSTIN (its first two digits)' });
    }
    if (v.gstTreatment === 'overseas' && v.state && v.state !== FOREIGN_STATE_CODE) ctx.addIssue({ code: 'custom', path: ['state'], message: `Overseas parties use ${FOREIGN_STATE_CODE} · Other countries` });
    if (v.openingBalance && dec(v.openingBalance).gt(0) && !v.openingBalanceDate) ctx.addIssue({ code: 'custom', path: ['openingBalanceDate'], message: 'Enter the date the balance was carried over' });
    if (v.contacts.filter((c) => c.isPrimary).length > 1) ctx.addIssue({ code: 'custom', path: ['contacts'], message: 'Only one contact person can be primary' });
    if (v.bankAccounts.filter((b) => b.isPrimary).length > 1) ctx.addIssue({ code: 'custom', path: ['bankAccounts'], message: 'Only one bank account can be primary' });
  });

export type PartyFormValues = z.infer<typeof partyFormSchema>;
type AddressForm = PartyFormValues['billing'];

const emptyAddress = (): AddressForm => ({ attention: '', line1: '', line2: '', city: '', stateCode: '', postalCode: '', country: 'IN', phone: '' });
const addressForm = (a: PartyAddress | undefined): AddressForm =>
  a ? { attention: a.attention ?? '', line1: a.line1, line2: a.line2 ?? '', city: a.city ?? '', stateCode: a.stateCode ?? '', postalCode: a.postalCode ?? '', country: a.country, phone: a.phone ?? '' } : emptyAddress();
const defaultOf = (p: Party, kind: 'billing' | 'shipping') => p.addresses.find((a) => a.kind === kind && a.isDefault) ?? p.addresses.find((a) => a.kind === kind);

export function emptyPartyForm(): PartyFormValues {
  return {
    customerType: 'business', salutation: '', firstName: '', lastName: '', companyName: '', displayName: '', email: '', phone: '', mobile: '', website: '',
    gstTreatment: '', gstin: '', pan: '', state: '', paymentTermDays: '', creditLimit: '', openingBalance: '', openingBalanceDate: '', notes: '',
    billing: emptyAddress(), shipping: emptyAddress(), contacts: [], bankAccounts: [],
  };
}

export function partyToForm(p: Party): PartyFormValues {
  const s = (v: string | null | undefined) => v ?? '';
  return {
    customerType: p.customerType === 'individual' ? 'individual' : 'business',
    salutation: s(p.salutation), firstName: s(p.firstName), lastName: s(p.lastName), companyName: s(p.companyName), displayName: p.displayName,
    email: s(p.email), phone: s(p.phone), mobile: s(p.mobile), website: s(p.website),
    gstTreatment: p.gstTreatment, gstin: s(p.gstin), pan: s(p.pan), state: s(p.state),
    paymentTermDays: p.paymentTermDays === null ? '' : String(p.paymentTermDays),
    creditLimit: p.creditLimit ? toAmount(p.creditLimit) : '',
    openingBalance: dec(p.openingBalance).isZero() ? '' : toAmount(p.openingBalance),
    openingBalanceDate: s(p.openingBalanceDate), notes: s(p.notes),
    billing: addressForm(defaultOf(p, 'billing')), shipping: addressForm(defaultOf(p, 'shipping')),
    contacts: p.contactPersons.map((c) => ({
      id: c.id, salutation: s(c.salutation), firstName: c.firstName, lastName: s(c.lastName), email: s(c.email), phone: s(c.phone), mobile: s(c.mobile),
      designation: s(c.designation), department: s(c.department), isPrimary: c.isPrimary,
    })),
    bankAccounts: (p.bankAccounts ?? []).map((b) => ({ id: b.id, accountHolderName: b.accountHolderName, bankName: b.bankName, ifsc: b.ifsc, accountNumber: '', accountNumberMasked: b.accountNumberMasked, isPrimary: b.isPrimary })),
  };
}

const nul = (v: string) => (v.trim() === '' ? null : v.trim());

/** Form → shared body. Extra (non-default) addresses of an existing party are kept unchanged. */
export function formToBody(v: PartyFormValues, kind: PartyKind, existing?: Party): PartyBody {
  const addr = (a: AddressForm, k: 'billing' | 'shipping') =>
    a.line1.trim() ? [{ kind: k, attention: nul(a.attention), line1: a.line1.trim(), line2: nul(a.line2), city: nul(a.city), stateCode: nul(a.stateCode), postalCode: nul(a.postalCode), country: a.country, phone: nul(a.phone), isDefault: true }] : [];
  const keep = existing
    ? existing.addresses
        .filter((a) => a !== defaultOf(existing, 'billing') && a !== defaultOf(existing, 'shipping'))
        .map(({ id: _id, ...a }) => ({ ...a, isDefault: false }))
    : [];
  return {
    ...(kind === 'customer' ? { customerType: v.customerType, creditLimit: nul(v.creditLimit) } : {}),
    displayName: v.displayName.trim(),
    salutation: nul(v.salutation), firstName: nul(v.firstName), lastName: nul(v.lastName), companyName: nul(v.companyName),
    email: nul(v.email), phone: nul(v.phone), mobile: nul(v.mobile), website: nul(v.website),
    gstTreatment: v.gstTreatment as PartyBody['gstTreatment'],
    gstin: nul(v.gstin), pan: nul(v.pan), state: nul(v.state),
    paymentTermDays: v.paymentTermDays === '' ? null : Number(v.paymentTermDays),
    openingBalance: v.openingBalance || '0',
    openingBalanceDate: v.openingBalance && dec(v.openingBalance).gt(0) ? nul(v.openingBalanceDate) : null,
    notes: nul(v.notes),
    addresses: [...addr(v.billing, 'billing'), ...addr(v.shipping, 'shipping'), ...keep],
    contactPersons: v.contacts.map(({ id: _id, ...c }) => ({
      salutation: nul(c.salutation), firstName: c.firstName.trim(), lastName: nul(c.lastName), email: nul(c.email), phone: nul(c.phone), mobile: nul(c.mobile),
      designation: nul(c.designation), department: nul(c.department), isPrimary: c.isPrimary,
    })),
    ...(kind === 'vendor'
      ? {
          bankAccounts: v.bankAccounts.map((b) => ({
            accountHolderName: b.accountHolderName.trim(), bankName: b.bankName.trim(), ifsc: b.ifsc, isPrimary: b.isPrimary,
            ...(b.accountNumber ? { accountNumber: b.accountNumber } : b.id ? { keepAccountNumberOf: b.id } : {}),
          })),
        }
      : {}),
  };
}

/** Backend field names → form field names, for attaching server validation errors. */
export const SERVER_FIELD_MAP: Record<string, string> = { placeOfSupply: 'state', sourceOfSupply: 'state', contactPersons: 'contacts' };
