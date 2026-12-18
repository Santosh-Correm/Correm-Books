import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { fromDbDate, fromDbDateOrNull, money } from '../../../common/utils/db-values.js';
import { z } from '../../../openapi/zod.js';
import type { PayrollRunFull, PayrollRunListRow } from '../repositories/payroll.repository.js';
import { employeeDisplayName } from '../services/employee-lookup.js';
import { PayComponentDto, PayTotalsDto } from './employee.dto.js';

const STATUS = z.enum(['draft', 'approved', 'paid', 'void']);
// Inline (not registered) so their nullable uses generate plain `T | null` types.
const AccountRefDto = z.object({ id: z.string(), name: z.string(), code: z.string().nullable() });
const JournalRefDto = z.object({ id: z.string(), entryNumber: z.string() });

export const PayrollRunSummaryDto = z
  .object({
    id: z.string(), payrollNumber: z.string(), periodStart: z.string(), periodEnd: z.string(), payDate: z.string(), status: STATUS,
    employeeCount: z.number(), grossTotal: z.string(), deductionsTotal: z.string(), netTotal: z.string(), paymentDate: z.string().nullable(), version: z.number(),
  })
  .openapi('PayrollRunSummary');

export const PayrollRunDto = PayrollRunSummaryDto.extend({
  expenseAccount: AccountRefDto,
  payableAccount: AccountRefDto,
  deductionsAccount: AccountRefDto.nullable(),
  paidThroughAccount: AccountRefDto.nullable(),
  paymentReference: z.string().nullable(),
  notes: z.string().nullable(),
  approvedAt: z.string().nullable(),
  paidAt: z.string().nullable(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  lines: z.array(
    z.object({
      lineNumber: z.number(),
      employee: z.object({
        id: z.string(), employeeNumber: z.string(), displayName: z.string(), department: z.string().nullable(), designation: z.string().nullable(), status: z.enum(['active', 'inactive']),
      }),
      grossAmount: z.string(),
      deductions: z.string(),
      netAmount: z.string(),
      components: z.array(PayComponentDto),
    }),
  ),
  journals: z
    .object({ approval: JournalRefDto.nullable(), payment: JournalRefDto.nullable() })
    .openapi({ description: 'The current (not reversed) ledger postings of the run' }),
}).openapi('PayrollRun');

export const PayrollListMetaDto = PageMetaSchema.extend({
  totals: PayTotalsDto.openapi({ description: 'Totals of every run matching the filter, void runs excluded' }),
}).openapi('PayrollListMeta');

const AccountOptionDto = z.object({ id: z.string(), name: z.string(), code: z.string().nullable(), subtype: z.string() }).openapi('PayrollAccountOption');

export const PayrollDefaultsDto = z
  .object({
    employees: z.array(
      z.object({
        id: z.string(), employeeNumber: z.string(), displayName: z.string(), department: z.string().nullable(), designation: z.string().nullable(),
        components: z.array(PayComponentDto).openapi({ description: 'Standing monthly pay as entered on the employee' }),
      }),
    ),
    accounts: z.object({
      expense: z.array(AccountOptionDto).openapi({ description: 'Active expense accounts (gross pay)' }),
      liability: z.array(AccountOptionDto).openapi({ description: 'Active liability accounts usable for net pay and deductions' }),
      payment: z.array(AccountOptionDto).openapi({ description: 'Active bank, cash and other accounts net pay can be paid from' }),
    }),
    suggested: z.object({
      expenseAccountId: z.string().nullable().openapi({ description: '"Salaries and Employee Wages" when the chart has it' }),
      payableAccountId: z.string().nullable().openapi({ description: 'An existing liability account named for salaries or payroll, if any' }),
      deductionsAccountId: z.string().nullable().openapi({ description: 'An existing liability account named for deductions, if any' }),
    }),
  })
  .openapi('PayrollDefaults');

export const PayrollHistoryEntryDto = z
  .object({
    payrollRunId: z.string(), payrollNumber: z.string(), periodStart: z.string(), periodEnd: z.string(), payDate: z.string(), status: STATUS,
    paymentDate: z.string().nullable(), grossAmount: z.string(), deductions: z.string(), netAmount: z.string(),
  })
  .openapi('PayrollHistoryEntry');

export function toPayrollSummaryDto(r: PayrollRunListRow | PayrollRunFull): z.output<typeof PayrollRunSummaryDto> {
  return {
    id: r.id, payrollNumber: r.payrollNumber, periodStart: fromDbDate(r.periodStart), periodEnd: fromDbDate(r.periodEnd), payDate: fromDbDate(r.payDate), status: r.status,
    employeeCount: '_count' in r ? r._count.lines : r.lines.length,
    grossTotal: money(r.grossTotal), deductionsTotal: money(r.deductionsTotal), netTotal: money(r.netTotal), paymentDate: fromDbDateOrNull(r.paymentDate), version: r.version,
  };
}

export function toPayrollDto(r: PayrollRunFull, journals: z.output<typeof PayrollRunDto>['journals']): z.output<typeof PayrollRunDto> {
  return {
    ...toPayrollSummaryDto(r),
    expenseAccount: r.expenseAccount,
    payableAccount: r.payableAccount,
    deductionsAccount: r.deductionsAccount,
    paidThroughAccount: r.paidThrough,
    paymentReference: r.paymentReference,
    notes: r.notes,
    approvedAt: r.approvedAt?.toISOString() ?? null,
    paidAt: r.paidAt?.toISOString() ?? null,
    voidedAt: r.voidedAt?.toISOString() ?? null,
    voidReason: r.voidReason,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    lines: r.lines.map((l) => ({
      lineNumber: l.lineNumber,
      employee: {
        id: l.employee.id, employeeNumber: l.employee.employeeNumber, displayName: employeeDisplayName(l.employee),
        department: l.employee.department, designation: l.employee.designation, status: l.employee.status === 'inactive' ? 'inactive' : 'active',
      },
      grossAmount: money(l.grossAmount),
      deductions: money(l.deductions),
      netAmount: money(l.netAmount),
      components: l.components.map((c) => ({ kind: c.kind, name: c.name, amount: money(c.amount), position: c.position })),
    })),
    journals,
  };
}
