import { z } from 'zod';
import type { Employee, EmployeeCreateBody, EmployeeUpdateBody } from '../api';
import { AMOUNT, cleanAmount, componentsToBody, componentsToForm, payComponentSchema } from './pay-model';

/** The backend's employee rules (employees validators), checked before saving. */
const PAN = /^$|^[A-Z]{3}[ABCFGHJLPT][A-Z][0-9]{4}[A-Z]$/;
const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const ACCOUNT_NUMBER = /^[0-9]{6,20}$/;
const PHONE = /^$|^[+0-9 ()-]{6,20}$/;
const EMAIL = /^$|^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EMPLOYEE_NUMBER = /^$|^[A-Za-z0-9][A-Za-z0-9/_-]*$/;
const DATE = /^$|^\d{4}-\d{2}-\d{2}$/;
const UAN = /^$|^[0-9]{12}$/;
const ESI_NUMBER = /^$|^[0-9]{10,17}$/;

const upper = (v: string) => v.trim().toUpperCase();

export const employeeFormSchema = z
  .object({
    employeeNumber: z.string().trim().max(30, 'At most 30 characters').regex(EMPLOYEE_NUMBER, 'Use letters, digits, "/", "-" or "_"'),
    firstName: z.string().trim().min(1, 'Enter the first name').max(100, 'At most 100 characters'),
    lastName: z.string().trim().max(100, 'At most 100 characters'),
    email: z.string().trim().max(254).regex(EMAIL, 'Enter a valid email address'),
    phone: z.string().trim().regex(PHONE, 'Enter a valid phone number'),
    department: z.string().trim().max(100, 'At most 100 characters'),
    designation: z.string().trim().max(100, 'At most 100 characters'),
    dateOfJoining: z.string().regex(DATE, 'Enter a valid date'),
    dateOfExit: z.string().regex(DATE, 'Enter a valid date'),
    pan: z.string().refine((v) => PAN.test(upper(v)), 'PAN must be 5 letters, 4 digits and a letter (the 4th letter is the holder type)'),
    workState: z.string(),
    bank: z.object({ accountHolderName: z.string().trim().max(200), bankName: z.string().trim().max(200), ifsc: z.string(), accountNumber: z.string().trim() }),
    /** Last four digits of the stored number (edit only); the number itself never reaches the browser. */
    bankStoredLast4: z.string().nullable(),
    /** The user chose to type a new account number. */
    bankReplace: z.boolean(),
    /** The user removed the stored bank account. */
    bankRemoved: z.boolean(),
    notes: z.string().trim().max(2000, 'At most 2000 characters'),
    salaryComponents: z.array(payComponentSchema).max(50, 'At most 50 components'),
    pfApplicable: z.boolean(),
    uan: z.string().trim().regex(UAN, 'UAN is 12 digits'),
    esiApplicable: z.boolean(),
    esiNumber: z.string().trim().regex(ESI_NUMBER, 'ESI number is 10 to 17 digits'),
    ptApplicable: z.boolean(),
    monthlyTds: z.string().refine((v) => v.trim() === '' || AMOUNT.test(cleanAmount(v)), 'Enter an amount of 0 or more with up to 2 decimals, or leave it empty'),
  })
  .superRefine((v, ctx) => {
    if (v.dateOfJoining && v.dateOfExit && v.dateOfExit < v.dateOfJoining) ctx.addIssue({ code: 'custom', path: ['dateOfExit'], message: 'The date of exit cannot be before the date of joining' });
    if (!hasBank(v)) return;
    if (!v.bank.accountHolderName) ctx.addIssue({ code: 'custom', path: ['bank', 'accountHolderName'], message: 'Enter the account holder name' });
    if (!v.bank.bankName) ctx.addIssue({ code: 'custom', path: ['bank', 'bankName'], message: 'Enter the bank name' });
    if (!IFSC.test(upper(v.bank.ifsc))) ctx.addIssue({ code: 'custom', path: ['bank', 'ifsc'], message: 'IFSC is 4 letters, a zero and 6 letters or digits' });
    if (needsAccountNumber(v) && !ACCOUNT_NUMBER.test(v.bank.accountNumber)) ctx.addIssue({ code: 'custom', path: ['bank', 'accountNumber'], message: 'Account number must be 6 to 20 digits' });
  });

export type EmployeeFormValues = z.infer<typeof employeeFormSchema>;

/** A bank account is kept or entered: a stored one not removed, or any bank field typed. */
export function hasBank(v: Pick<EmployeeFormValues, 'bank' | 'bankStoredLast4' | 'bankRemoved'>): boolean {
  const typed = !!(v.bank.accountHolderName.trim() || v.bank.bankName.trim() || v.bank.ifsc.trim() || v.bank.accountNumber.trim());
  return typed || (!!v.bankStoredLast4 && !v.bankRemoved);
}

/** A number must be typed for a new account, or when replacing the stored one. */
export const needsAccountNumber = (v: Pick<EmployeeFormValues, 'bankStoredLast4' | 'bankReplace' | 'bankRemoved'>) => !v.bankStoredLast4 || v.bankReplace || v.bankRemoved;

export function emptyEmployeeForm(): EmployeeFormValues {
  return {
    employeeNumber: '', firstName: '', lastName: '', email: '', phone: '', department: '', designation: '', dateOfJoining: '', dateOfExit: '', pan: '', workState: '',
    bank: { accountHolderName: '', bankName: '', ifsc: '', accountNumber: '' }, bankStoredLast4: null, bankReplace: false, bankRemoved: false,
    notes: '',
    salaryComponents: [{ kind: 'earning', name: 'Basic', amount: '', pfWage: false }],
    pfApplicable: false, uan: '', esiApplicable: false, esiNumber: '', ptApplicable: false, monthlyTds: '',
  };
}

const s = (v: string | null | undefined) => v ?? '';

export function employeeToForm(e: Employee): EmployeeFormValues {
  return {
    employeeNumber: e.employeeNumber, firstName: e.firstName, lastName: s(e.lastName), email: s(e.email), phone: s(e.phone), department: s(e.department),
    designation: s(e.designation), dateOfJoining: s(e.dateOfJoining), dateOfExit: s(e.dateOfExit), pan: s(e.pan), workState: s(e.workState),
    bank: { accountHolderName: s(e.bankAccount?.accountHolderName), bankName: s(e.bankAccount?.bankName), ifsc: s(e.bankAccount?.ifsc), accountNumber: '' },
    bankStoredLast4: e.bankAccount?.accountNumberLast4 ?? null,
    bankReplace: false,
    bankRemoved: false,
    notes: s(e.notes),
    salaryComponents: componentsToForm(e.salaryComponents),
    pfApplicable: e.statutory.pfApplicable,
    uan: s(e.statutory.uan),
    esiApplicable: e.statutory.esiApplicable,
    esiNumber: s(e.statutory.esiNumber),
    ptApplicable: e.statutory.ptApplicable,
    monthlyTds: s(e.statutory.monthlyTds),
  };
}

const nul = (v: string) => (v.trim() === '' ? null : v.trim());

function bankBody(v: EmployeeFormValues, editing: boolean): EmployeeCreateBody['bankAccount'] {
  if (!hasBank(v)) return editing && v.bankStoredLast4 ? null : undefined;
  return {
    accountHolderName: v.bank.accountHolderName.trim(),
    bankName: v.bank.bankName.trim(),
    ifsc: upper(v.bank.ifsc),
    // Write-only: sent only when typed; otherwise the backend keeps the stored (encrypted) number.
    ...(needsAccountNumber(v) ? { accountNumber: v.bank.accountNumber.trim() } : {}),
  };
}

/** Form → the backend's create body. */
export function employeeFormToCreateBody(v: EmployeeFormValues): EmployeeCreateBody {
  const bankAccount = bankBody(v, false);
  return {
    employeeNumber: nul(v.employeeNumber),
    firstName: v.firstName.trim(),
    lastName: nul(v.lastName),
    email: nul(v.email),
    phone: nul(v.phone),
    department: nul(v.department),
    designation: nul(v.designation),
    dateOfJoining: nul(v.dateOfJoining),
    dateOfExit: nul(v.dateOfExit),
    pan: nul(upper(v.pan)),
    workState: nul(v.workState),
    ...(bankAccount !== undefined ? { bankAccount } : {}),
    notes: nul(v.notes),
    salaryComponents: componentsToBody(v.salaryComponents),
    pfApplicable: v.pfApplicable,
    uan: nul(v.uan),
    esiApplicable: v.esiApplicable,
    esiNumber: nul(v.esiNumber),
    ptApplicable: v.ptApplicable,
    monthlyTds: nul(cleanAmount(v.monthlyTds)),
  };
}

/** Form → the backend's update body (every field sent; the account number only when typed). */
export function employeeFormToUpdateBody(v: EmployeeFormValues, version: number): EmployeeUpdateBody {
  const { bankAccount: _ignored, employeeNumber, ...rest } = employeeFormToCreateBody(v);
  const bankAccount = bankBody(v, true);
  return { ...rest, ...(employeeNumber ? { employeeNumber } : {}), ...(bankAccount !== undefined ? { bankAccount } : {}), version };
}

/** Business rules the backend reports with a `field` → this form's field. */
export const EMPLOYEE_FIELD_MAP: Record<string, string> = { bankAccount: 'bank' };
