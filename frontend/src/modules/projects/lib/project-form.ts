import { z } from 'zod';
import type { BillingMethod, BudgetType, Project, ProjectCreateBody, ProjectUpdateBody } from '../api';
import { formatMinutes, parseDuration } from './duration';

/** Patterns of the backend's project body (openapi: projects POST/PUT). */
const AMOUNT = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;
const RATE = /^(0|[1-9]\d{0,14})(\.\d{1,4})?$/;
const CODE = /^[A-Za-z0-9][A-Za-z0-9/_.-]{0,29}$/;
const SAC = /^[0-9]{4}([0-9]{2}){0,2}$/;
const BUDGET_MINUTES_MAX = 60_000_000;
const NAME_MAX = 100;

/** "1,250.50" or "₹ 01250.5" as typed → "1250.5" (text only, never a float). */
export const cleanNumber = (v: string) => v.replace(/[,\s₹]/g, '').replace(/^0+(?=\d)/, '');
const positive = (v: string) => /[1-9]/.test(v);
/** A rate the backend accepts, or null for blank or unreadable text. */
export const validRate = (v: string) => { const c = cleanNumber(v); return c && RATE.test(c) ? c : null; };
const validAmount = (v: string) => { const c = cleanNumber(v); return c && AMOUNT.test(c) ? c : null; };

const taskSchema = z.object({
  id: z.string().optional(),
  name: z.string().trim().min(1, 'Name the task').max(100, 'At most 100 characters'),
  description: z.string().trim().max(500, 'At most 500 characters'),
  ratePerHour: z.string(),
  billable: z.boolean(),
  status: z.enum(['active', 'inactive']),
  /** Budget hours as typed (hours-per-task budgets): "12", "12:30", "12.5". */
  budgetHours: z.string(),
  loggedMinutes: z.number(),
});

const staffSchema = z.object({
  employeeId: z.string(),
  name: z.string(),
  employeeNumber: z.string().nullable(),
  employeeActive: z.boolean(),
  ratePerHour: z.string(),
  /** Budget hours as typed (hours-per-staff budgets). */
  budgetHours: z.string(),
  loggedMinutes: z.number(),
});

/** Zoho Books' budget options, in its order. */
export const BUDGET_TYPES: readonly { value: BudgetType; label: string }[] = [
  { value: 'none', label: 'No budget' },
  { value: 'amount', label: 'Total project cost' },
  { value: 'hours', label: 'Total project hours' },
  { value: 'hours_per_task', label: 'Hours per task' },
  { value: 'hours_per_staff', label: 'Hours per staff' },
];
export const budgetTypeLabel = (t: BudgetType) => BUDGET_TYPES.find((b) => b.value === t)?.label ?? t;

/** Why typed budget hours are not acceptable (blank is allowed: no budget), or null. */
export function budgetHoursProblem(raw: string): string | null {
  if (!raw.trim()) return null;
  const m = parseDuration(raw);
  if (m === null || m < 1) return 'Hours (12) or hours and minutes (12:30)';
  if (m > BUDGET_MINUTES_MAX) return 'At most 1,000,000 hours';
  return null;
}

/** Minutes of typed budget hours, or null when blank or not readable. */
export const budgetMinutesOf = (raw: string): number | null => (raw.trim() && !budgetHoursProblem(raw) ? parseDuration(raw) : null);

export const projectFormSchema = z
  .object({
    projectName: z.string().trim().min(1, 'Enter the project name').max(NAME_MAX, 'At most 100 characters'),
    projectCode: z.string().trim().refine((v) => v === '' || CODE.test(v), 'Letters, digits, "/", "_", "." and "-", starting with a letter or digit (at most 30)'),
    customerId: z.string().nullable().refine((v) => !!v, 'Choose the customer the project is for'),
    customerLabel: z.string().optional(),
    billingMethod: z.enum(['fixed_cost', 'project_hours', 'task_hours', 'staff_hours']),
    fixedCostAmount: z.string(),
    hourlyRate: z.string(),
    budgetType: z.enum(['none', 'hours', 'amount', 'hours_per_task', 'hours_per_staff']),
    budgetHours: z.string(),
    budgetAmount: z.string(),
    description: z.string().trim().max(2000, 'At most 2000 characters'),
    incomeAccountId: z.string().nullable(),
    incomeAccountLabel: z.string().optional(),
    taxRateId: z.string().nullable(),
    sacCode: z.string().trim().refine((v) => v === '' || SAC.test(v), 'SAC is 4, 6 or 8 digits'),
    tasks: z.array(taskSchema).max(100, 'At most 100 tasks'),
    staff: z.array(staffSchema).max(200, 'At most 200 staff'),
  })
  .superRefine((v, ctx) => {
    // The backend's rules (project.service resolveFields), shown before saving.
    if (v.billingMethod === 'fixed_cost') {
      const a = validAmount(v.fixedCostAmount);
      if (!a || !positive(a)) ctx.addIssue({ code: 'custom', path: ['fixedCostAmount'], message: 'Enter the project price, more than zero with up to 2 decimals' });
    }
    if (v.billingMethod === 'project_hours') {
      const r = validRate(v.hourlyRate);
      if (!r || !positive(r)) ctx.addIssue({ code: 'custom', path: ['hourlyRate'], message: 'Enter the hourly rate, more than zero with up to 4 decimals' });
    }
    if (v.budgetType === 'hours') {
      const m = parseDuration(v.budgetHours);
      if (m === null || m < 1) ctx.addIssue({ code: 'custom', path: ['budgetHours'], message: 'Enter the budgeted hours, e.g. 120 or 120:30' });
      else if (m > BUDGET_MINUTES_MAX) ctx.addIssue({ code: 'custom', path: ['budgetHours'], message: 'At most 1,000,000 hours' });
    }
    if (v.budgetType === 'amount') {
      const a = validAmount(v.budgetAmount);
      if (!a || !positive(a)) ctx.addIssue({ code: 'custom', path: ['budgetAmount'], message: 'Enter the budgeted amount, more than zero with up to 2 decimals' });
    }
    const seen = new Set<string>();
    v.tasks.forEach((t, i) => {
      const key = t.name.trim().toLowerCase();
      if (key && seen.has(key)) ctx.addIssue({ code: 'custom', path: ['tasks', i, 'name'], message: 'Another task already has this name' });
      seen.add(key);
      if (t.ratePerHour.trim() && !validRate(t.ratePerHour)) ctx.addIssue({ code: 'custom', path: ['tasks', i, 'ratePerHour'], message: 'Up to 4 decimals' });
      const problem = v.budgetType === 'hours_per_task' ? budgetHoursProblem(t.budgetHours) : null;
      if (problem) ctx.addIssue({ code: 'custom', path: ['tasks', i, 'budgetHours'], message: problem });
    });
    v.staff.forEach((s, i) => {
      if (s.ratePerHour.trim() && !validRate(s.ratePerHour)) ctx.addIssue({ code: 'custom', path: ['staff', i, 'ratePerHour'], message: 'Up to 4 decimals' });
      const problem = v.budgetType === 'hours_per_staff' ? budgetHoursProblem(s.budgetHours) : null;
      if (problem) ctx.addIssue({ code: 'custom', path: ['staff', i, 'budgetHours'], message: problem });
    });
    // Hours per task / per staff need at least one budget (the backend refuses the project otherwise).
    if (v.budgetType === 'hours_per_task' && !v.tasks.some((t) => budgetMinutesOf(t.budgetHours) !== null)) {
      ctx.addIssue({ code: 'custom', path: ['tasks'], message: 'Enter budget hours for at least one task, or choose another budget.' });
    }
    if (v.budgetType === 'hours_per_staff' && !v.staff.some((s) => budgetMinutesOf(s.budgetHours) !== null)) {
      ctx.addIssue({ code: 'custom', path: ['staff'], message: 'Enter budget hours for at least one staff member, or choose another budget.' });
    }
  });

export type ProjectFormValues = z.infer<typeof projectFormSchema>;
export type TaskFormValue = ProjectFormValues['tasks'][number];
export type StaffFormValue = ProjectFormValues['staff'][number];

export const emptyTask = (): TaskFormValue => ({ name: '', description: '', ratePerHour: '', billable: true, status: 'active', budgetHours: '', loggedMinutes: 0 });

export function emptyProjectForm(pre: { customerId?: string | null; customerLabel?: string | undefined } = {}): ProjectFormValues {
  return {
    projectName: '',
    projectCode: '',
    customerId: pre.customerId ?? null,
    customerLabel: pre.customerLabel,
    billingMethod: 'project_hours',
    fixedCostAmount: '',
    hourlyRate: '',
    budgetType: 'none',
    budgetHours: '',
    budgetAmount: '',
    description: '',
    incomeAccountId: null,
    taxRateId: null,
    sacCode: '',
    tasks: [],
    staff: [],
  };
}

export function projectToForm(p: Project, incomeAccountLabel?: string): ProjectFormValues {
  return {
    projectName: p.projectName,
    projectCode: p.projectCode ?? '',
    customerId: p.customer.id,
    customerLabel: p.customer.displayName,
    billingMethod: p.billingMethod,
    fixedCostAmount: p.fixedCostAmount ?? '',
    hourlyRate: p.hourlyRate ?? '',
    budgetType: p.budgetType,
    budgetHours: p.budgetMinutes !== null ? formatMinutes(p.budgetMinutes) : '',
    budgetAmount: p.budgetAmount ?? '',
    description: p.description ?? '',
    incomeAccountId: p.incomeAccountId,
    incomeAccountLabel,
    taxRateId: p.taxRateId,
    sacCode: p.sacCode ?? '',
    tasks: p.tasks.map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description ?? '',
      ratePerHour: t.ratePerHour ?? '',
      billable: t.billable,
      status: t.status,
      budgetHours: t.budgetMinutes !== null ? formatMinutes(t.budgetMinutes) : '',
      loggedMinutes: t.loggedMinutes,
    })),
    staff: p.staff.map((s) => ({
      employeeId: s.employeeId,
      name: s.name,
      employeeNumber: s.employeeNumber,
      employeeActive: s.employeeActive,
      ratePerHour: s.ratePerHour ?? '',
      budgetHours: s.budgetMinutes !== null ? formatMinutes(s.budgetMinutes) : '',
      loggedMinutes: s.loggedMinutes,
    })),
  };
}

/** "<name> (copy)", shortened so it stays within the 100-character limit. */
export function copyName(name: string): string {
  const suffix = ' (copy)';
  return `${name.slice(0, NAME_MAX - suffix.length).trimEnd()}${suffix}`;
}

/**
 * A new project like `p` (Zoho's "Clone"): same customer, billing, budget, invoice
 * defaults, active tasks and active staff with their rates; no code (codes are
 * unique), no ids and no time.
 */
export function cloneToForm(p: Project, incomeAccountLabel?: string): ProjectFormValues {
  const f = projectToForm(p, incomeAccountLabel);
  return {
    ...f,
    projectName: copyName(p.projectName),
    projectCode: '',
    tasks: f.tasks.filter((t) => t.status === 'active').map(({ id: _id, ...t }) => ({ ...t, loggedMinutes: 0 })),
    staff: f.staff.filter((s) => s.employeeActive).map((s) => ({ ...s, loggedMinutes: 0 })),
  };
}

function headerFields(v: ProjectFormValues) {
  const m: BillingMethod = v.billingMethod;
  return {
    projectName: v.projectName.trim(),
    projectCode: v.projectCode.trim() || null,
    customerId: v.customerId ?? '',
    billingMethod: m,
    fixedCostAmount: m === 'fixed_cost' ? validAmount(v.fixedCostAmount) : null,
    hourlyRate: m === 'project_hours' ? validRate(v.hourlyRate) : null,
    budgetType: v.budgetType,
    budgetMinutes: v.budgetType === 'hours' ? parseDuration(v.budgetHours) : null,
    budgetAmount: v.budgetType === 'amount' ? validAmount(v.budgetAmount) : null,
    description: v.description.trim() || null,
    incomeAccountId: v.incomeAccountId,
    taxRateId: v.taxRateId,
    sacCode: v.sacCode.trim() || null,
  };
}

/** Budget hours go only with the budget type they belong to (the backend clears the others). */
const taskBody = (t: TaskFormValue, budget: BudgetType) => ({
  name: t.name.trim(),
  description: t.description.trim() || null,
  ratePerHour: validRate(t.ratePerHour),
  billable: t.billable,
  budgetMinutes: budget === 'hours_per_task' ? budgetMinutesOf(t.budgetHours) : null,
});
const staffBody = (s: StaffFormValue, budget: BudgetType) => ({
  employeeId: s.employeeId,
  ratePerHour: validRate(s.ratePerHour),
  budgetMinutes: budget === 'hours_per_staff' ? budgetMinutesOf(s.budgetHours) : null,
});

/** Body of POST /projects. Rates of other billing methods are kept (they apply if the method is changed later). */
export function toCreateBody(v: ProjectFormValues): ProjectCreateBody {
  return { ...headerFields(v), tasks: v.tasks.map((t) => taskBody(t, v.budgetType)), staff: v.staff.map((s) => staffBody(s, v.budgetType)) };
}

/** Body of PUT /projects/:id: the full task and staff lists (left out = removed). */
export function toUpdateBody(v: ProjectFormValues, version: number): ProjectUpdateBody {
  return {
    ...headerFields(v),
    tasks: v.tasks.map((t) => ({ ...taskBody(t, v.budgetType), ...(t.id ? { id: t.id } : {}), status: t.status })),
    staff: v.staff.map((s) => staffBody(s, v.budgetType)),
    version,
  };
}

/** Backend business rules → the form field they are about. */
export const RULE_FIELDS: Record<string, string> = {
  fixed_cost_required: 'fixedCostAmount',
  fixed_cost_below_invoiced: 'fixedCostAmount',
  hourly_rate_required: 'hourlyRate',
  budget_hours_required: 'budgetHours',
  budget_amount_required: 'budgetAmount',
  budget_task_hours_required: 'tasks.root',
  budget_staff_hours_required: 'staff.root',
  billing_method_locked: 'billingMethod',
  customer_locked: 'customerId',
  customer_unknown: 'customerId',
  customer_inactive: 'customerId',
  tax_rate_unknown: 'taxRateId',
  tax_rate_inactive: 'taxRateId',
  account_unknown: 'incomeAccountId',
  account_inactive: 'incomeAccountId',
  account_not_allowed: 'incomeAccountId',
};
