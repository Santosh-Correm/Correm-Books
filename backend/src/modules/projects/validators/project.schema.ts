import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, Money, OptionalText, PositiveMoney, UnitRate } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';

export const BILLING_METHODS = ['fixed_cost', 'project_hours', 'task_hours', 'staff_hours'] as const;
/**
 * How a project's progress is budgeted (Zoho Books' budget options): none; total
 * project cost (amount); total project hours (hours); budget hours on each task
 * (hours_per_task); budget hours for each staff member (hours_per_staff).
 */
export const BUDGET_TYPES = ['none', 'hours', 'amount', 'hours_per_task', 'hours_per_staff'] as const;

const ProjectName = z.string().trim().min(1).max(100);
const ProjectCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9/_.-]{0,29}$/, 'Project codes use letters, digits, "/", "_", "." and "-" (max 30).');
const Sac = z.string().trim().regex(/^[0-9]{4}([0-9]{2}){0,2}$/, 'SAC must be 4, 6 or 8 digits.');
const Rate = UnitRate.openapi({ description: 'Hourly rate (up to 4 decimals), before tax' });
/** Whole minutes of one time entry (1 minute to 24 hours). */
export const EntryMinutes = z.number().int().min(1).max(1440).openapi({ description: 'Whole minutes, 1–1440' });
/** A budget of time in whole minutes (1 minute to 1,000,000 hours). */
const BudgetMinutes = z.number().int().min(1).max(60_000_000);
const TaskBudget = BudgetMinutes.optional().nullable().openapi({ description: 'Budgeted time of the task in minutes (only with budgetType hours_per_task)' });
const StaffBudget = BudgetMinutes.optional().nullable().openapi({ description: 'Budgeted time of the staff member in minutes (only with budgetType hours_per_staff)' });

export const TaskBody = z
  .object({
    name: z.string().trim().min(1).max(100),
    description: OptionalText(500),
    ratePerHour: Rate.optional().nullable().openapi({ description: 'Used when the project bills task hours' }),
    billable: z.boolean().optional().openapi({ description: 'Defaults to true; time on a non-billable task is never invoiced' }),
    budgetMinutes: TaskBudget,
  })
  .strict();
export type TaskInput = z.output<typeof TaskBody>;

/** A task in the full list sent with a project edit: with id = existing task, without = new. */
export const TaskSyncBody = TaskBody.extend({ id: z.uuid().optional(), status: z.enum(['active', 'inactive']).optional() }).strict();
export type TaskSyncInput = z.output<typeof TaskSyncBody>;

export const TaskUpdateBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: OptionalText(500),
    ratePerHour: Rate.optional().nullable(),
    billable: z.boolean().optional(),
    status: z.enum(['active', 'inactive']).optional(),
    budgetMinutes: TaskBudget,
  })
  .strict();
export type TaskUpdateInput = z.output<typeof TaskUpdateBody>;

export const StaffBody = z
  .object({
    employeeId: z.uuid(),
    ratePerHour: Rate.optional().nullable().openapi({ description: 'Used when the project bills staff hours' }),
    budgetMinutes: StaffBudget,
  })
  .strict();
export type StaffInput = z.output<typeof StaffBody>;

/** Change a staff member's rate and/or budget; a field left out keeps its value, null clears it. */
export const StaffUpdateBody = z
  .object({
    ratePerHour: Rate.nullable().optional().openapi({ description: 'Hourly rate (staff-hours projects); null clears it' }),
    budgetMinutes: StaffBudget,
  })
  .strict()
  .refine((b) => b.ratePerHour !== undefined || b.budgetMinutes !== undefined, { error: 'Send ratePerHour, budgetMinutes or both.' });
export type StaffUpdateInput = z.output<typeof StaffUpdateBody>;

const projectFields = {
  projectName: ProjectName,
  projectCode: ProjectCode.optional().nullable(),
  customerId: z.uuid(),
  billingMethod: z.enum(BILLING_METHODS).openapi({ description: 'fixed_cost: a fixed price; project_hours / task_hours / staff_hours: logged hours at the project, task or staff rate' }),
  fixedCostAmount: Money.optional().nullable().openapi({ description: 'Total price (fixed_cost only, > 0)' }),
  hourlyRate: Rate.optional().nullable().openapi({ description: 'Hourly rate (project_hours only, > 0)' }),
  budgetType: z
    .enum(BUDGET_TYPES)
    .optional()
    .openapi({
      description:
        'none; amount = total project cost (budgetAmount); hours = total project hours (budgetMinutes); hours_per_task = budget minutes on each task (at least one task); hours_per_staff = budget minutes for each staff member (at least one). Budgets of another type are cleared when the type changes.',
    }),
  budgetMinutes: BudgetMinutes.optional().nullable().openapi({ description: 'Budgeted time in minutes (budgetType hours)' }),
  budgetAmount: Money.optional().nullable().openapi({ description: 'Budgeted amount (budgetType amount, > 0)' }),
  description: OptionalText(2000),
  incomeAccountId: z.uuid().optional().nullable().openapi({ description: 'Income account of invoice lines; defaults to the Sales account' }),
  taxRateId: z.uuid().optional().nullable().openapi({ description: 'Tax rate of invoice lines; none when empty' }),
  sacCode: Sac.optional().nullable().openapi({ description: 'SAC of invoice lines (4, 6 or 8 digits)' }),
};

export const ProjectCreateBody = z
  .object({
    ...projectFields,
    tasks: z.array(TaskBody).max(100).optional(),
    staff: z.array(StaffBody).max(200).optional(),
  })
  .strict();
export type ProjectCreateInput = z.output<typeof ProjectCreateBody>;

export const ProjectUpdateBody = updateBodyOf({
  ...projectFields,
  tasks: z.array(TaskSyncBody).max(100).openapi({ description: 'When given, the full task list: tasks left out are deleted (refused if they have time)' }),
  staff: z.array(StaffBody).max(200).openapi({ description: 'When given, the full staff list: staff left out are removed (refused if they logged time)' }),
});
export type ProjectUpdateInput = z.output<typeof ProjectUpdateBody>;

export const ProjectListQuery = PageQuerySchema.extend({
  status: z.enum(['active', 'inactive']).optional(),
  customerId: z.uuid().optional(),
  billingMethod: z.enum(BILLING_METHODS).optional(),
  search: z.string().trim().max(50).optional().openapi({ description: 'Name or code contains' }),
});

export const ProjectVersionBody = z.object({ version: z.number().int().min(1) }).strict();

export const ProjectTaskParams = z.object({ id: z.uuid(), taskId: z.uuid() });
export const ProjectStaffParams = z.object({ id: z.uuid(), staffId: z.uuid() });

export const ProjectInvoiceBody = z
  .object({
    from: IsoDate.optional().openapi({ description: 'Bill time logged on or after this day (time-based projects)' }),
    to: IsoDate.optional().openapi({ description: 'Bill time logged on or before this day (time-based projects)' }),
    invoiceDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
    amount: PositiveMoney.optional().openapi({ description: 'Fixed-cost projects: amount to invoice; defaults to what is left of the price' }),
    lineLayout: z
      .enum(['project', 'task', 'staff', 'entry'])
      .optional()
      .openapi({
        description:
          'Time-based projects: how billed time is shown on the invoice — one line for the project, per task, per staff member, or per time entry. Project hours allow all four; task hours task or entry; staff hours staff or entry. Default: task (staff for staff hours).',
      }),
  })
  .strict()
  .refine((b) => !b.from || !b.to || b.from <= b.to, { error: 'The start of the period cannot be after its end.', path: ['to'] });
export type ProjectInvoiceInput = z.output<typeof ProjectInvoiceBody>;

const timeEntryFields = {
  projectId: z.uuid(),
  taskId: z.uuid(),
  employeeId: z.uuid(),
  workDate: IsoDate,
  minutes: EntryMinutes,
  notes: OptionalText(500),
  billable: z.boolean().optional().openapi({ description: "Defaults to the task's setting; always false on a non-billable task" }),
};
export const TimeEntryCreateBody = z.object(timeEntryFields).strict();
export type TimeEntryCreateInput = z.output<typeof TimeEntryCreateBody>;
export const TimeEntryUpdateBody = updateBodyOf(timeEntryFields);
export type TimeEntryUpdateInput = z.output<typeof TimeEntryUpdateBody>;

export const TimeEntryListQuery = PageQuerySchema.extend({
  projectId: z.uuid().optional(),
  employeeId: z.uuid().optional(),
  taskId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  billing: z.enum(['billed', 'unbilled']).optional().openapi({ description: 'billed = on an invoice that is not void' }),
  billable: z.enum(['true', 'false']).optional(),
});
