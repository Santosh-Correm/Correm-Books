import { fromDbDate, money, moneyOrNull, plainOrNull } from '../../../common/utils/db-values.js';
import { z } from '../../../openapi/zod.js';
import type { ProjectListRow } from '../repositories/project.repository.js';
import type { TimeEntryFull } from '../repositories/time-entry.repository.js';
import type { ProjectInvoiceResult, ProjectSummary } from '../services/project-billing.service.js';
import type { ProjectView } from '../services/project.service.js';
import { isBilled } from '../services/time-entry.service.js';
import { BUDGET_TYPES } from '../validators/project.schema.js';

const Party = z.object({ id: z.string(), displayName: z.string() });
const BillingMethod = z.enum(['fixed_cost', 'project_hours', 'task_hours', 'staff_hours']);
const Status = z.enum(['active', 'inactive']);
const Minutes = z.number().int().openapi({ description: 'Whole minutes' });
const BudgetType = z.enum(BUDGET_TYPES).openapi({ description: 'none, amount (total project cost), hours (total project hours), hours_per_task, hours_per_staff' });

export const ProjectSummaryDto = z
  .object({
    id: z.string(),
    projectName: z.string(),
    projectCode: z.string().nullable(),
    customer: Party,
    billingMethod: BillingMethod,
    status: Status,
    budgetType: BudgetType,
    loggedMinutes: Minutes,
    unbilledMinutes: Minutes.openapi({ description: 'Billable minutes not on an invoice that is not void' }),
    version: z.number(),
  })
  .openapi('ProjectSummary');

export const ProjectTaskDto = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    ratePerHour: z.string().nullable(),
    billable: z.boolean(),
    status: Status,
    budgetMinutes: z.number().int().nullable().openapi({ description: 'Budgeted minutes (hours-per-task budgets)' }),
    loggedMinutes: Minutes,
  })
  .openapi('ProjectTask');

export const ProjectStaffDto = z
  .object({
    id: z.string(),
    employeeId: z.string(),
    employeeNumber: z.string().nullable(),
    name: z.string(),
    employeeActive: z.boolean(),
    ratePerHour: z.string().nullable(),
    budgetMinutes: z.number().int().nullable().openapi({ description: 'Budgeted minutes (hours-per-staff budgets)' }),
    loggedMinutes: Minutes,
  })
  .openapi('ProjectStaffMember');

export const ProjectDto = ProjectSummaryDto.extend({
  fixedCostAmount: z.string().nullable(),
  hourlyRate: z.string().nullable(),
  budgetMinutes: z.number().int().nullable(),
  budgetAmount: z.string().nullable(),
  description: z.string().nullable(),
  incomeAccountId: z.string().nullable(),
  taxRateId: z.string().nullable(),
  sacCode: z.string().nullable(),
  tasks: z.array(ProjectTaskDto),
  staff: z.array(ProjectStaffDto),
  createdAt: z.string(),
  updatedAt: z.string(),
}).openapi('Project');

export const StaffOptionDto = z.object({ id: z.string(), employeeNumber: z.string(), name: z.string() }).openapi('ProjectStaffOption');

const Breakdown = { loggedMinutes: Minutes, billableMinutes: Minutes, billedMinutes: Minutes, unbilledMinutes: Minutes };

export const ProjectBillingSummaryDto = z
  .object({
    projectId: z.string(),
    billingMethod: BillingMethod,
    ...Breakdown,
    unbilledValue: z.string().openapi({ description: 'Estimate: unbilled billable time at current rates (before tax)' }),
    unbilledValueComplete: z.boolean().openapi({ description: 'False when some unbilled time has no rate yet (left out of the estimate)' }),
    invoicedAmount: z.string().openapi({ description: 'Before tax, invoices that are not void' }),
    fixedCostAmount: z.string().nullable(),
    remainingFixedAmount: z.string().nullable().openapi({ description: 'Fixed-cost projects: price not yet invoiced' }),
    budget: z
      .object({
        type: z.enum(['hours', 'amount', 'hours_per_task', 'hours_per_staff']),
        budgetMinutes: z.number().int().nullable().openapi({ description: 'Hours budgets: budgeted minutes (per task / per staff: the sum of their budgets)' }),
        budgetAmount: z.string().nullable().openapi({ description: 'Amount budget (total project cost)' }),
        usedMinutes: z.number().int().nullable().openapi({ description: 'Hours budgets: all logged minutes' }),
        usedAmount: z.string().nullable().openapi({ description: 'Amount budget: invoiced (before tax) plus unbilled time at current rates' }),
        remainingMinutes: z.number().int().nullable().openapi({ description: 'Budget − used; negative when over budget' }),
        remainingAmount: z.string().nullable().openapi({ description: 'Budget − used; negative when over budget' }),
        percent: z.string().openapi({ description: 'Used ÷ budget × 100 (2 decimals); may exceed 100' }),
        overBudget: z.boolean(),
        lines: z
          .array(
            z.object({
              id: z.string().openapi({ description: 'Task id (hours_per_task) or employee id (hours_per_staff)' }),
              name: z.string(),
              budgetMinutes: z.number().int().nullable().openapi({ description: 'Null: no budget for this task / person' }),
              usedMinutes: Minutes,
              remainingMinutes: z.number().int().nullable(),
              percent: z.string().nullable(),
              overBudget: z.boolean(),
            }),
          )
          .openapi({ description: 'hours_per_task: one line per task; hours_per_staff: one per staff member; empty for the other budget types' }),
      })
      .nullable(),
    invoices: z.array(
      z.object({
        invoiceId: z.string(),
        invoiceNumber: z.string(),
        invoiceDate: z.string(),
        status: z.string(),
        total: z.string(),
        kind: z.enum(['time', 'fixed']),
        amount: z.string().openapi({ description: 'Billed for the project, before tax' }),
      }),
    ),
    tasks: z.array(z.object({ taskId: z.string(), name: z.string(), ...Breakdown })),
    staff: z.array(z.object({ employeeId: z.string(), name: z.string(), ...Breakdown })),
  })
  .openapi('ProjectBillingSummary');

export const ProjectInvoiceResultDto = z
  .object({
    invoice: z.object({ id: z.string(), invoiceNumber: z.string(), invoiceDate: z.string(), status: z.string(), taxableTotal: z.string(), total: z.string() }),
    kind: z.enum(['time', 'fixed']),
    amount: z.string(),
    entriesBilled: z.number().int(),
    minutesBilled: z.number().int(),
  })
  .openapi('ProjectInvoiceResult');

export const TimeEntryDto = z
  .object({
    id: z.string(),
    project: z.object({ id: z.string(), projectName: z.string(), projectCode: z.string().nullable() }),
    task: z.object({ id: z.string(), name: z.string() }),
    employee: z.object({ id: z.string(), name: z.string() }),
    workDate: z.string(),
    minutes: Minutes,
    notes: z.string().nullable(),
    billable: z.boolean(),
    billed: z.boolean().openapi({ description: 'On an invoice that is not void' }),
    invoice: z.object({ id: z.string(), invoiceNumber: z.string(), status: z.string() }).nullable().openapi({ description: 'The invoice that billed this time (only while billed)' }),
    billedRate: z.string().nullable(),
    version: z.number(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('TimeEntry');

export const TimeEntryPageMetaDto = z
  .object({
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
    totalPages: z.number(),
    totalMinutes: Minutes.openapi({ description: 'All entries matching the filters (every page)' }),
    billableMinutes: Minutes,
    billedMinutes: Minutes,
    unbilledMinutes: Minutes,
  })
  .openapi('TimeEntryPageMeta');

export function toProjectSummaryDto(p: ProjectListRow, minutes: { logged: number; unbilled: number } | undefined): z.output<typeof ProjectSummaryDto> {
  return {
    id: p.id,
    projectName: p.projectName,
    projectCode: p.projectCode,
    customer: p.customer,
    billingMethod: p.billingMethod,
    status: p.status,
    budgetType: p.budgetType,
    loggedMinutes: minutes?.logged ?? 0,
    unbilledMinutes: minutes?.unbilled ?? 0,
    version: p.version,
  };
}

export function toProjectDto(v: ProjectView): z.output<typeof ProjectDto> {
  const p = v.project;
  return {
    ...toProjectSummaryDto(p, { logged: v.loggedMinutes, unbilled: v.unbilledMinutes }),
    fixedCostAmount: moneyOrNull(p.fixedCostAmount),
    hourlyRate: plainOrNull(p.hourlyRate),
    budgetMinutes: p.budgetMinutes,
    budgetAmount: moneyOrNull(p.budgetAmount),
    description: p.description,
    incomeAccountId: p.incomeAccountId,
    taxRateId: p.taxRateId,
    sacCode: p.sacCode,
    tasks: p.tasks.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      ratePerHour: plainOrNull(t.ratePerHour),
      billable: t.billable,
      status: t.status,
      budgetMinutes: t.budgetMinutes,
      loggedMinutes: v.taskMinutes.get(t.id) ?? 0,
    })),
    staff: p.staff.map((s) => {
      const e = v.employees.get(s.employeeId);
      return {
        id: s.id,
        employeeId: s.employeeId,
        employeeNumber: e?.employeeNumber ?? null,
        name: e?.name ?? 'Employee',
        employeeActive: e?.active ?? false,
        ratePerHour: plainOrNull(s.ratePerHour),
        budgetMinutes: s.budgetMinutes,
        loggedMinutes: v.staffMinutes.get(s.employeeId) ?? 0,
      };
    }),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

export function toBillingSummaryDto(s: ProjectSummary): z.output<typeof ProjectBillingSummaryDto> {
  return {
    projectId: s.project.id,
    billingMethod: s.project.billingMethod,
    loggedMinutes: s.loggedMinutes,
    billableMinutes: s.billableMinutes,
    billedMinutes: s.billedMinutes,
    unbilledMinutes: s.unbilledMinutes,
    unbilledValue: s.unbilledValue,
    unbilledValueComplete: s.unbilledValueComplete,
    invoicedAmount: s.invoicedAmount,
    fixedCostAmount: s.fixedCostAmount,
    remainingFixedAmount: s.remainingFixedAmount,
    budget: s.budget,
    invoices: s.invoices.map((r) => ({
      invoiceId: r.invoice.id,
      invoiceNumber: r.invoice.invoiceNumber,
      invoiceDate: fromDbDate(r.invoice.invoiceDate),
      status: r.invoice.status,
      total: money(r.invoice.total),
      kind: r.kind,
      amount: money(r.amount),
    })),
    tasks: s.tasks,
    staff: s.staff,
  };
}

export function toProjectInvoiceResultDto(r: ProjectInvoiceResult): z.output<typeof ProjectInvoiceResultDto> {
  return {
    invoice: {
      id: r.invoice.id,
      invoiceNumber: r.invoice.invoiceNumber,
      invoiceDate: fromDbDate(r.invoice.invoiceDate),
      status: r.invoice.status,
      taxableTotal: money(r.invoice.taxableTotal),
      total: money(r.invoice.total),
    },
    kind: r.kind,
    amount: r.amount,
    entriesBilled: r.entriesBilled,
    minutesBilled: r.minutesBilled,
  };
}

export function toTimeEntryDto(e: TimeEntryFull, employeeName: string): z.output<typeof TimeEntryDto> {
  const billed = isBilled(e);
  return {
    id: e.id,
    project: { id: e.project.id, projectName: e.project.projectName, projectCode: e.project.projectCode },
    task: e.task,
    employee: { id: e.employeeId, name: employeeName },
    workDate: fromDbDate(e.workDate),
    minutes: e.minutes,
    notes: e.notes,
    billable: e.billable,
    billed,
    invoice: billed && e.invoice ? e.invoice : null,
    billedRate: billed ? plainOrNull(e.billedRate) : null,
    version: e.version,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}
