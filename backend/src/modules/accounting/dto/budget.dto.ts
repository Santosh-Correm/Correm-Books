import { z } from '../../../openapi/zod.js';
import { BUDGET_PERIODS, BUDGET_SECTIONS, type BudgetPeriodRange, type BudgetYear, type ComparisonRow, type VarianceCell } from '../domain/budgets.js';
import type { BudgetAccountRef } from '../repositories/budget.repository.js';
import type { BudgetPrefill, BudgetSummary, BudgetView, BudgetVsActuals } from '../services/budget.service.js';

const FiscalYearDto = z
  .object({
    startYear: z.number().openapi({ description: 'Calendar year in which the financial year starts' }),
    label: z.string().openapi({ example: '2026-27' }),
    start: z.string().openapi({ example: '2026-04-01' }),
    end: z.string().openapi({ example: '2027-03-31' }),
  })
  .openapi('BudgetFiscalYear');

const PeriodDto = z
  .object({
    index: z.number(),
    label: z.string().openapi({ example: 'Apr 2026' }),
    title: z.string().openapi({ description: 'Spelled out (for assistive technology)', example: 'April 2026' }),
    start: z.string(),
    end: z.string(),
  })
  .openapi('BudgetPeriod');

const BudgetAccountDto = z
  .object({
    id: z.string(),
    code: z.string().nullable(),
    name: z.string(),
    type: z.enum(BUDGET_SECTIONS).openapi({ description: 'Account type (also the budget section)' }),
    subtype: z.string(),
    isActive: z.boolean(),
  })
  .openapi('BudgetAccount');

const PeriodKind = z.enum(BUDGET_PERIODS);

const SectionTotalsDto = z.object({ periods: z.array(z.string()), total: z.string() }).openapi('BudgetSectionTotals');

export const BudgetSummaryDto = z
  .object({
    id: z.string(),
    name: z.string(),
    fiscalYear: FiscalYearDto,
    period: PeriodKind,
    notes: z.string().nullable(),
    accountCount: z.number(),
    incomeTotal: z.string().openapi({ description: 'Total budgeted income for the year' }),
    expenseTotal: z.string().openapi({ description: 'Total budgeted expenses for the year' }),
    netTotal: z.string().openapi({ description: 'Income − expenses' }),
    assetTotal: z.string().openapi({ description: 'Total budgeted movement of asset accounts for the year' }),
    liabilityTotal: z.string().openapi({ description: 'Total budgeted movement of liability accounts for the year' }),
    equityTotal: z.string().openapi({ description: 'Total budgeted movement of equity accounts for the year' }),
    version: z.number(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('BudgetSummary');

export const BudgetDto = z
  .object({
    id: z.string(),
    name: z.string(),
    fiscalYear: FiscalYearDto,
    period: PeriodKind,
    notes: z.string().nullable(),
    version: z.number(),
    createdAt: z.string(),
    updatedAt: z.string(),
    periods: z.array(PeriodDto),
    lines: z.array(
      z.object({
        accountId: z.string(),
        account: BudgetAccountDto,
        amounts: z.array(z.string()).openapi({ description: 'One amount per period, in order' }),
        total: z.string(),
      }),
    ),
    totals: z.object({
      income: SectionTotalsDto,
      expense: SectionTotalsDto,
      asset: SectionTotalsDto,
      liability: SectionTotalsDto,
      equity: SectionTotalsDto,
      net: SectionTotalsDto.openapi({ description: 'Income − expenses (balance-sheet accounts are not part of it)' }),
    }),
  })
  .openapi('Budget');

const VarianceCellDto = z
  .object({
    budget: z.string(),
    actual: z.string(),
    variance: z.string().openapi({ description: 'actual − budget' }),
    variancePercent: z.string().nullable().openapi({ description: 'variance ÷ |budget| × 100; null when the budget is zero' }),
  })
  .openapi('BudgetVarianceCell');

const ComparisonRowDto = z
  .object({ periods: z.array(VarianceCellDto).openapi({ description: 'Periods 0..through' }), total: VarianceCellDto.openapi({ description: 'The included periods together' }) })
  .openapi('BudgetComparisonRow');

export const BudgetVsActualsDto = z
  .object({
    budget: z.object({ id: z.string(), name: z.string(), fiscalYear: FiscalYearDto, period: PeriodKind, version: z.number() }),
    periods: z.array(PeriodDto).openapi({ description: 'Every period of the budget (the figures cover 0..through)' }),
    through: z.number().openapi({ description: 'Last period included' }),
    accounts: z.array(
      ComparisonRowDto.extend({
        accountId: z.string(),
        account: BudgetAccountDto,
        section: z.enum(BUDGET_SECTIONS).openapi({ description: 'The account type: income and expense (profit and loss), then asset, liability and equity (balance sheet)' }),
      }),
    ),
    totals: z.object({
      income: ComparisonRowDto,
      expense: ComparisonRowDto,
      asset: ComparisonRowDto,
      liability: ComparisonRowDto,
      equity: ComparisonRowDto,
      net: ComparisonRowDto.openapi({ description: 'Income − expenses (balance-sheet accounts are not part of it)' }),
    }),
  })
  .openapi('BudgetVsActuals');

export const BudgetPrefillDto = z
  .object({
    fiscalYear: FiscalYearDto,
    sourceYear: FiscalYearDto.openapi({ description: 'The financial year the actuals come from' }),
    period: PeriodKind,
    basis: z.enum(['previous_year_actuals']),
    adjustPercent: z.string().openapi({ description: 'Percentage applied to the actuals', example: '10.00' }),
    periods: z.array(PeriodDto),
    lines: z.array(
      z.object({
        accountId: z.string(),
        account: BudgetAccountDto,
        amounts: z.array(z.string()).openapi({ description: 'Actual net movement per period of the source year, adjusted by adjustPercent (negative results become 0.00)' }),
      }),
    ),
  })
  .openapi('BudgetPrefill');

export const BudgetFiscalYearsDto = z
  .object({ fiscalYearStartMonth: z.number(), current: FiscalYearDto, years: z.array(FiscalYearDto) })
  .openapi('BudgetFiscalYears');

const year = (y: BudgetYear) => ({ startYear: y.startYear, label: y.label, start: y.start, end: y.end });
const period = (p: BudgetPeriodRange) => ({ index: p.index, label: p.label, title: p.title, start: p.start, end: p.end });
const account = (a: BudgetAccountRef) => ({ id: a.id, code: a.code, name: a.name, type: a.type, subtype: a.subtype, isActive: a.isActive });
const cell = (c: VarianceCell) => ({ budget: c.budget, actual: c.actual, variance: c.variance, variancePercent: c.variancePercent });
const comparisonRow = (r: ComparisonRow) => ({ periods: r.periods.map(cell), total: cell(r.total) });

export function toBudgetSummaryDto(s: BudgetSummary): z.output<typeof BudgetSummaryDto> {
  return {
    id: s.budget.id,
    name: s.budget.name,
    fiscalYear: year(s.year),
    period: s.budget.period,
    notes: s.budget.notes,
    accountCount: s.accountCount,
    incomeTotal: s.incomeTotal,
    expenseTotal: s.expenseTotal,
    netTotal: s.netTotal,
    assetTotal: s.assetTotal,
    liabilityTotal: s.liabilityTotal,
    equityTotal: s.equityTotal,
    version: s.budget.version,
    createdAt: s.budget.createdAt.toISOString(),
    updatedAt: s.budget.updatedAt.toISOString(),
  };
}

export function toBudgetDto(v: BudgetView): z.output<typeof BudgetDto> {
  return {
    id: v.budget.id,
    name: v.budget.name,
    fiscalYear: year(v.year),
    period: v.budget.period,
    notes: v.budget.notes,
    version: v.budget.version,
    createdAt: v.budget.createdAt.toISOString(),
    updatedAt: v.budget.updatedAt.toISOString(),
    periods: v.periods.map(period),
    lines: v.lines.map((l) => ({ accountId: l.account.id, account: account(l.account), amounts: l.amounts, total: l.total })),
    totals: v.totals,
  };
}

export function toBudgetVsActualsDto(r: BudgetVsActuals): z.output<typeof BudgetVsActualsDto> {
  const byId = new Map(r.accounts.map((a) => [a.id, a]));
  return {
    budget: { id: r.budget.id, name: r.budget.name, fiscalYear: year(r.year), period: r.budget.period, version: r.budget.version },
    periods: r.periods.map(period),
    through: r.through,
    accounts: r.comparison.accounts.flatMap((c) => {
      const a = byId.get(c.accountId);
      return a ? [{ accountId: c.accountId, account: account(a), section: c.section, ...comparisonRow(c) }] : [];
    }),
    totals: {
      income: comparisonRow(r.comparison.totals.income),
      expense: comparisonRow(r.comparison.totals.expense),
      asset: comparisonRow(r.comparison.totals.asset),
      liability: comparisonRow(r.comparison.totals.liability),
      equity: comparisonRow(r.comparison.totals.equity),
      net: comparisonRow(r.comparison.totals.net),
    },
  };
}

export function toBudgetPrefillDto(p: BudgetPrefill): z.output<typeof BudgetPrefillDto> {
  return {
    fiscalYear: year(p.year),
    sourceYear: year(p.sourceYear),
    period: p.period,
    basis: 'previous_year_actuals',
    adjustPercent: p.adjustPercent,
    periods: p.periods.map(period),
    lines: p.lines.map((l) => ({ accountId: l.account.id, account: account(l.account), amounts: l.amounts })),
  };
}
