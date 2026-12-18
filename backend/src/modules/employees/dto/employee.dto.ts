import { fromDbDateOrNull, money, moneyOrNull } from '../../../common/utils/db-values.js';
import type { Employee } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import { payTotals } from '../domain/payroll-math.js';
import type { EmployeeFull } from '../repositories/employee.repository.js';
import { employeeDisplayName } from '../services/employee-lookup.js';

export const PayComponentDto = z
  .object({
    kind: z.enum(['earning', 'deduction']), name: z.string(), amount: z.string(), position: z.number(),
    pfWage: z.boolean().openapi({ description: 'Earning counted in PF wages' }),
  })
  .openapi('PayComponent');

export const PayTotalsDto = z
  .object({ gross: z.string().openapi({ description: 'Σ earnings' }), deductions: z.string().openapi({ description: 'Σ deductions' }), net: z.string().openapi({ description: 'gross − deductions' }) })
  .openapi('PayTotals');

export const EmployeeSummaryDto = z
  .object({
    id: z.string(), employeeNumber: z.string(), firstName: z.string(), lastName: z.string().nullable(), displayName: z.string(),
    email: z.string().nullable(), phone: z.string().nullable(), department: z.string().nullable(), designation: z.string().nullable(),
    dateOfJoining: z.string().nullable(), status: z.enum(['active', 'inactive']), version: z.number(),
  })
  .openapi('EmployeeSummary');

export const EmployeeDto = EmployeeSummaryDto.extend({
  dateOfExit: z.string().nullable(),
  pan: z.string().nullable(),
  workState: z.string().nullable(),
  bankAccount: z
    .object({
      accountHolderName: z.string().nullable(), bankName: z.string().nullable(), ifsc: z.string().nullable(),
      accountNumberLast4: z.string().nullable().openapi({ description: 'Last four digits only; the full number is never returned' }),
      accountNumberMasked: z.string().nullable().openapi({ example: 'XXXXXX9012' }),
    })
    .nullable(),
  notes: z.string().nullable(),
  statutory: z
    .object({
      pfApplicable: z.boolean(), uan: z.string().nullable(), esiApplicable: z.boolean(), esiNumber: z.string().nullable(), ptApplicable: z.boolean(),
      monthlyTds: z.string().nullable().openapi({ description: 'TDS on salary withheld each month, as entered by the organisation' }),
    })
    .openapi({ description: 'Which statutory deductions apply to the employee; they are calculated only when switched on in the payroll settings, from the rates the organisation entered' }),
  salaryComponents: z.array(PayComponentDto),
  standingPay: PayTotalsDto.openapi({ description: 'Sums of the standing components (display only; payroll runs hold their own figures)' }),
  usage: z
    .object({ payrollRuns: z.number(), projects: z.number(), timeEntries: z.number() })
    .openapi({ description: 'Where the employee is used; an employee in use cannot be deleted, only deactivated' }),
  createdAt: z.string(),
  updatedAt: z.string(),
}).openapi('Employee');

export function toEmployeeSummaryDto(e: Employee): z.output<typeof EmployeeSummaryDto> {
  return {
    id: e.id, employeeNumber: e.employeeNumber, firstName: e.firstName, lastName: e.lastName, displayName: employeeDisplayName(e),
    email: e.email, phone: e.phone, department: e.department, designation: e.designation, dateOfJoining: fromDbDateOrNull(e.dateOfJoining),
    status: e.status, version: e.version,
  };
}

export type EmployeeUsage = z.output<typeof EmployeeDto>['usage'];

export function toEmployeeDto(e: EmployeeFull, usage: EmployeeUsage): z.output<typeof EmployeeDto> {
  const components = e.salaryComponents.map((c) => ({ kind: c.kind, name: c.name, amount: money(c.amount), position: c.position, pfWage: c.pfWage }));
  const hasBank = !!(e.bankAccountHolder ?? e.bankName ?? e.bankIfsc ?? e.accountNumberLast4);
  return {
    ...toEmployeeSummaryDto(e),
    dateOfExit: fromDbDateOrNull(e.dateOfExit),
    pan: e.pan,
    workState: e.workState,
    bankAccount: hasBank
      ? {
          accountHolderName: e.bankAccountHolder, bankName: e.bankName, ifsc: e.bankIfsc,
          accountNumberLast4: e.accountNumberLast4, accountNumberMasked: e.accountNumberLast4 ? `XXXXXX${e.accountNumberLast4}` : null,
        }
      : null,
    notes: e.notes,
    statutory: {
      pfApplicable: e.pfApplicable, uan: e.uan, esiApplicable: e.esiApplicable, esiNumber: e.esiNumber, ptApplicable: e.ptApplicable, monthlyTds: moneyOrNull(e.monthlyTds),
    },
    salaryComponents: components,
    standingPay: payTotals(components),
    usage,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

/** Directory export: no PAN, no bank details, no pay. */
export function toEmployeeCsvRow(e: Employee): Record<string, string | null> {
  return {
    employeeNumber: e.employeeNumber, name: employeeDisplayName(e), department: e.department, designation: e.designation,
    email: e.email, phone: e.phone, dateOfJoining: fromDbDateOrNull(e.dateOfJoining), status: e.status,
  };
}

export const EMPLOYEE_CSV_HEADER = 'employeeNumber,name,department,designation,email,phone,dateOfJoining,status\r\n';
