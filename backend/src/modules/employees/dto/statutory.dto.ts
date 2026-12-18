import { z } from '../../../openapi/zod.js';

const AccountOptionDto = z.object({ id: z.string(), name: z.string(), code: z.string().nullable(), subtype: z.string() });

const SlabDto = z.object({
  stateCode: z.string(),
  minMonthlyGross: z.string(),
  maxMonthlyGross: z.string().nullable(),
  monthlyAmount: z.string(),
  specialMonth: z.number().nullable(),
  specialAmount: z.string().nullable(),
});

export const StatutorySettingsDto = z
  .object({
    version: z.number().openapi({ description: '0 until the settings are first saved' }),
    pfEnabled: z.boolean(),
    pfEmployeeRate: z.string().nullable(),
    pfEmployerRate: z.string().nullable(),
    pfWageCeiling: z.string().nullable(),
    esiEnabled: z.boolean(),
    esiEmployeeRate: z.string().nullable(),
    esiEmployerRate: z.string().nullable(),
    esiWageLimit: z.string().nullable(),
    ptEnabled: z.boolean(),
    tdsEnabled: z.boolean(),
    pfPayableAccountId: z.string().nullable(),
    esiPayableAccountId: z.string().nullable(),
    ptPayableAccountId: z.string().nullable(),
    tdsPayableAccountId: z.string().nullable().openapi({ description: 'The system TDS Payable account until another is chosen' }),
    employerContributionAccountId: z.string().nullable(),
    ptSlabs: z.array(SlabDto),
    confirmedBy: z.string().nullable().openapi({ description: 'Who last confirmed the figures are the organisation\'s own' }),
    confirmedAt: z.string().nullable(),
    updatedAt: z.string().nullable(),
    anyEnabled: z.boolean(),
    notice: z.string(),
    rounding: z.string(),
    accountOptions: z.object({
      liability: z.array(AccountOptionDto).openapi({ description: 'Active other current liability accounts (PF, ESI, professional tax and TDS payable)' }),
      expense: z.array(AccountOptionDto).openapi({ description: 'Active expense accounts (employer contributions)' }),
    }),
    systemTdsPayableAccountId: z.string().nullable(),
  })
  .openapi('PayrollStatutorySettings');

export const StatutoryDefaultAccountsDto = z
  .object({
    pfPayableAccountId: z.string().nullable(),
    esiPayableAccountId: z.string().nullable(),
    ptPayableAccountId: z.string().nullable(),
    employerContributionAccountId: z.string().nullable(),
    tdsPayableAccountId: z.string().nullable().openapi({ description: 'The system TDS Payable account' }),
    created: z.array(z.string()).openapi({ description: 'Names of the accounts created now (existing ones are reused)' }),
  })
  .openapi('PayrollStatutoryDefaultAccounts');

const AmountsDto = z.object({
  pfWages: z.string().openapi({ description: 'PF wages the rates were applied to (after the ceiling)' }),
  pfEmployee: z.string(),
  pfEmployer: z.string(),
  esiWages: z.string(),
  esiEmployee: z.string(),
  esiEmployer: z.string(),
  professionalTax: z.string(),
  tds: z.string(),
  total: z.string().openapi({ description: 'PF + ESI (both shares) + professional tax + TDS' }),
});

export const StatutorySummaryDto = z
  .object({
    from: z.string(),
    to: z.string(),
    notice: z.string(),
    runs: z.array(z.object({ id: z.string(), payrollNumber: z.string(), periodStart: z.string(), periodEnd: z.string(), status: z.enum(['approved', 'paid']) })),
    truncated: z.boolean().openapi({ description: 'True when the period has more runs than one summary covers; narrow the dates' }),
    employees: z.array(
      AmountsDto.extend({
        employee: z.object({ id: z.string(), employeeNumber: z.string(), displayName: z.string(), uan: z.string().nullable(), esiNumber: z.string().nullable() }),
        runs: z.number(),
      }),
    ),
    totals: AmountsDto,
  })
  .openapi('PayrollStatutorySummary');

export type StatutorySummary = z.output<typeof StatutorySummaryDto>;

export const STATUTORY_SUMMARY_CSV_HEADER = 'employeeNumber,name,uan,esiNumber,runs,pfWages,pfEmployee,pfEmployer,esiWages,esiEmployee,esiEmployer,professionalTax,tds,total\r\n';

/** One CSV row per employee, then a totals row. */
export function statutorySummaryCsvRows(s: StatutorySummary): Record<string, string | number | null>[] {
  const amounts = (a: z.output<typeof AmountsDto>) => ({
    pfWages: a.pfWages, pfEmployee: a.pfEmployee, pfEmployer: a.pfEmployer, esiWages: a.esiWages, esiEmployee: a.esiEmployee, esiEmployer: a.esiEmployer,
    professionalTax: a.professionalTax, tds: a.tds, total: a.total,
  });
  return [
    ...s.employees.map((e) => ({ employeeNumber: e.employee.employeeNumber, name: e.employee.displayName, uan: e.employee.uan, esiNumber: e.employee.esiNumber, runs: e.runs, ...amounts(e) })),
    { employeeNumber: 'TOTAL', name: null, uan: null, esiNumber: null, runs: s.runs.length, ...amounts(s.totals) },
    { employeeNumber: 'NOTE', name: s.notice, uan: null, esiNumber: null, runs: null, pfWages: null, pfEmployee: null, pfEmployer: null, esiWages: null, esiEmployee: null, esiEmployer: null, professionalTax: null, tds: null, total: null },
  ];
}
