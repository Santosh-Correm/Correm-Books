import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { fromDbDate, fromDbDateOrNull, money } from '../../../common/utils/db-values.js';
import { z } from '../../../openapi/zod.js';
import { dec, toAmountString, ZERO } from '../../../common/money/money.js';
import type { PayrollRunFull, PayrollRunListRow } from '../repositories/payroll.repository.js';
import { employeeDisplayName } from '../services/employee-lookup.js';
import type { PayrollService } from '../services/payroll.service.js';
import { PayComponentDto, PayTotalsDto } from './employee.dto.js';

const STATUS = z.enum(['draft', 'approved', 'paid', 'void']);
// Inline (not registered) so their nullable uses generate plain `T | null` types.
const AccountRefDto = z.object({ id: z.string(), name: z.string(), code: z.string().nullable() });
const JournalRefDto = z.object({ id: z.string(), entryNumber: z.string() });
const STATUTORY_CODE = z.enum(['pf_employee', 'esi_employee', 'professional_tax', 'tds']);

export const PayrollRunComponentDto = PayComponentDto.extend({
  statutoryCode: STATUTORY_CODE.nullable().openapi({ description: 'Set on deductions calculated from the statutory settings (not editable; recalculated on save); null on rows typed by the user' }),
}).openapi('PayrollRunComponent');

const StatutoryAmountsDto = z.object({
  pfEmployee: z.string(), pfEmployer: z.string(), esiEmployee: z.string(), esiEmployer: z.string(), professionalTax: z.string(), tds: z.string(),
  otherDeductions: z.string().openapi({ description: 'Deductions typed by the user (credited to the run\'s deductions account)' }),
  employerContributions: z.string().openapi({ description: 'Employer PF + ESI (a cost on top of gross pay)' }),
});

const RunStatutoryDto = z
  .object({
    notice: z.string().openapi({ description: 'Always shown with calculated figures: they come from the organisation\'s own settings and are not verified as compliant' }),
    rounding: z.string(),
    calculated: z.boolean().openapi({ description: 'Whether the run was calculated with statutory settings (false for runs made before they existed)' }),
    anyEnabled: z.boolean().openapi({ description: 'Whether anything statutory was switched on when the run was calculated' }),
    settingsVersion: z.number().nullable().openapi({ description: 'Settings version the run was calculated with' }),
    calculatedAt: z.string().nullable(),
    currentSettingsVersion: z.number(),
    upToDate: z.boolean().openapi({ description: 'False when the settings changed since the run was calculated: a draft must be recalculated before approval' }),
    settings: z
      .object({
        pfEnabled: z.boolean(), pfEmployeeRate: z.string().nullable(), pfEmployerRate: z.string().nullable(), pfWageCeiling: z.string().nullable(),
        esiEnabled: z.boolean(), esiEmployeeRate: z.string().nullable(), esiEmployerRate: z.string().nullable(), esiWageLimit: z.string().nullable(),
        ptEnabled: z.boolean(), tdsEnabled: z.boolean(),
      })
      .nullable()
      .openapi({ description: 'The rates and limits the run was calculated with' }),
    totals: StatutoryAmountsDto,
    accounts: z.object({
      pfPayable: AccountRefDto.nullable(), esiPayable: AccountRefDto.nullable(), ptPayable: AccountRefDto.nullable(), tdsPayable: AccountRefDto.nullable(), employerContribution: AccountRefDto.nullable(),
    }),
  })
  .openapi('PayrollRunStatutory');

export const PayrollRunSummaryDto = z
  .object({
    id: z.string(), payrollNumber: z.string(), periodStart: z.string(), periodEnd: z.string(), payDate: z.string(), status: STATUS,
    employeeCount: z.number(), grossTotal: z.string(), deductionsTotal: z.string(), netTotal: z.string(),
    employerContributionsTotal: z.string().openapi({ description: 'Employer PF and ESI contributions (posted on top of gross pay)' }),
    paymentDate: z.string().nullable(), version: z.number(),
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
      employerPf: z.string(),
      employerEsi: z.string(),
      components: z.array(PayrollRunComponentDto),
      statutory: z.object({
        pfWages: z.string().openapi({ description: 'Σ earnings counted in PF wages' }),
        pfWagesCounted: z.string().nullable().openapi({ description: 'PF wages the rates were applied to (after the ceiling); null when PF did not apply' }),
        esiWages: z.string().nullable().openapi({ description: 'Gross pay ESI was applied to; null when ESI did not apply' }),
        warnings: z.array(z.string()).openapi({ description: 'Things to check, e.g. no professional tax slab for the work state' }),
        notes: z.array(z.string()),
      }),
    }),
  ),
  statutory: RunStatutoryDto,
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
    statutory: z
      .object({
        pfEnabled: z.boolean(), esiEnabled: z.boolean(), ptEnabled: z.boolean(), tdsEnabled: z.boolean(), anyEnabled: z.boolean(), settingsVersion: z.number(),
        notice: z.string(), rounding: z.string(),
      })
      .openapi({ description: 'What the payroll settings switch on (statutory rows are calculated by the server when a run is saved)' }),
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
    grossTotal: money(r.grossTotal), deductionsTotal: money(r.deductionsTotal), netTotal: money(r.netTotal), employerContributionsTotal: money(r.employerContributionsTotal),
    paymentDate: fromDbDateOrNull(r.paymentDate), version: r.version,
  };
}

export type RunStatutoryView = Awaited<ReturnType<PayrollService['statutoryView']>>;

export function toPayrollDto(r: PayrollRunFull, journals: z.output<typeof PayrollRunDto>['journals'], statutory: RunStatutoryView): z.output<typeof PayrollRunDto> {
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
      employerPf: money(l.employerPf),
      employerEsi: money(l.employerEsi),
      components: l.components.map((c) => ({ kind: c.kind, name: c.name, amount: money(c.amount), position: c.position, pfWage: c.pfWage, statutoryCode: c.statutoryCode })),
      statutory: (() => {
        const d = statutory.lines.get(l.employeeId);
        const pfWages = l.components.filter((c) => c.kind === 'earning' && c.pfWage).reduce((a, c) => a.plus(dec(money(c.amount))), ZERO);
        return { pfWages: toAmountString(pfWages), pfWagesCounted: d?.pfWagesCounted ?? null, esiWages: d?.esiWages ?? null, warnings: d?.warnings ?? [], notes: d?.notes ?? [] };
      })(),
    })),
    journals,
    statutory: {
      notice: statutory.notice, rounding: statutory.rounding, calculated: statutory.calculated, anyEnabled: statutory.anyEnabled, settingsVersion: statutory.settingsVersion,
      calculatedAt: statutory.calculatedAt, currentSettingsVersion: statutory.currentSettingsVersion, upToDate: statutory.upToDate, settings: statutory.settings,
      totals: statutory.totals, accounts: statutory.accounts,
    },
  };
}
