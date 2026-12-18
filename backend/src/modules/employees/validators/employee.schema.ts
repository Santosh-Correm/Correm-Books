import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { Email, IsoDate, Money, OptionalText, Phone, sortParam } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PanSchema, PlaceOfSupplySchema } from '../../gst/index.js';

/** A pay component entered by the user. Statutory deductions are never typed: they are calculated from the payroll settings. */
export const PayComponentBody = z
  .object({
    kind: z.enum(['earning', 'deduction']),
    name: z.string().trim().min(1, 'Name the component.').max(60, 'At most 60 characters.').openapi({ example: 'Basic' }),
    amount: Money.openapi({ description: 'Monthly amount entered by the user', example: '30000.00' }),
    pfWage: z.boolean().optional().openapi({ description: 'Earning counted in PF wages (used only when PF is switched on in the payroll settings). Earnings only.' }),
  })
  .strict()
  .refine((c) => !(c.kind === 'deduction' && c.pfWage === true), { message: 'Only earnings count toward PF wages.', path: ['pfWage'] });
export type PayComponentInput = z.output<typeof PayComponentBody>;

export const IFSC = z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'IFSC is 4 letters, a zero and 6 letters or digits.');

export const SalaryBankAccountBody = z
  .object({
    accountHolderName: z.string().trim().min(1).max(200),
    bankName: z.string().trim().min(1).max(200),
    ifsc: IFSC,
    accountNumber: z
      .string()
      .trim()
      .regex(/^[0-9]{6,20}$/, 'Account number must be 6 to 20 digits.')
      .optional()
      .openapi({ description: 'Write-only. Required for a new bank account; omit on update to keep the stored number. Never returned.' }),
  })
  .strict();
export type SalaryBankAccountInput = z.output<typeof SalaryBankAccountBody>;

const fields = {
  employeeNumber: z
    .string()
    .trim()
    .max(30)
    .regex(/^$|^[A-Za-z0-9][A-Za-z0-9/_-]*$/, 'Use letters, digits, "/", "-" or "_".')
    .optional()
    .nullable()
    .openapi({ description: 'Leave empty to take the next number of the employee series (EMP-…)' }),
  firstName: z.string().trim().min(1).max(100),
  lastName: OptionalText(100),
  email: Email.optional().nullable(),
  phone: Phone.optional().nullable(),
  department: OptionalText(100),
  designation: OptionalText(100),
  dateOfJoining: IsoDate.optional().nullable(),
  dateOfExit: IsoDate.optional().nullable(),
  pan: PanSchema.optional().nullable(),
  workState: PlaceOfSupplySchema.optional().nullable().openapi({ description: 'GST state code of the work location' }),
  bankAccount: SalaryBankAccountBody.optional().nullable().openapi({ description: 'Salary bank account; null removes it' }),
  notes: OptionalText(2000),
  salaryComponents: z.array(PayComponentBody).max(50).optional().openapi({ description: 'Standing monthly pay used to fill new payroll runs; replaces the stored list when sent' }),
  pfApplicable: z.boolean().optional().openapi({ description: 'PF is deducted for this employee when PF is switched on in the payroll settings' }),
  uan: z.string().trim().regex(/^[0-9]{12}$/, 'UAN is 12 digits.').optional().nullable().openapi({ description: 'Universal Account Number (PF), 12 digits', example: '100200300400' }),
  esiApplicable: z.boolean().optional().openapi({ description: 'ESI is deducted for this employee when ESI is switched on in the payroll settings' }),
  esiNumber: z.string().trim().regex(/^[0-9]{10,17}$/, 'ESI number is 10 to 17 digits.').optional().nullable().openapi({ description: 'ESI insurance number, 10 to 17 digits' }),
  ptApplicable: z.boolean().optional().openapi({ description: 'Professional tax is deducted (from the slabs of the work location state) when switched on in the payroll settings' }),
  monthlyTds: Money.optional().nullable().openapi({ description: 'TDS on salary to withhold each month, as worked out by your organisation (used when TDS is switched on in the payroll settings)', example: '2500.00' }),
};

export const EmployeeCreateBody = z.object(fields).strict();
export type EmployeeCreateInput = z.output<typeof EmployeeCreateBody>;

export const EmployeeUpdateBody = updateBodyOf(fields);
export type EmployeeUpdateInput = z.output<typeof EmployeeUpdateBody>;

export const EmployeeListQuery = PageQuerySchema.extend({
  status: z.enum(['active', 'inactive']).optional(),
  department: z.string().trim().max(100).optional(),
  search: z.string().trim().max(100).optional().openapi({ description: 'Name, employee number, email or designation' }),
  sort: sortParam(['employeeNumber', 'firstName', 'dateOfJoining', 'createdAt'], 'employeeNumber'),
});

export const EmployeeVersionBody = z.object({ version: z.number().int().min(1) }).strict();
