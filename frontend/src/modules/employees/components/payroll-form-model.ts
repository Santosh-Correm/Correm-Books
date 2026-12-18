import { addMonths, endOfMonth, format, isValid, parse, startOfMonth } from 'date-fns';
import { z } from 'zod';
import type { PayrollCreateBody, PayrollDefaults, PayrollRun } from '../api';
import { componentsToBody, componentsToForm, payComponentSchema, previewPay } from './pay-model';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export const payrollLineSchema = z.object({
  employeeId: z.string().min(1),
  employeeName: z.string(),
  employeeNumber: z.string(),
  components: z.array(payComponentSchema).min(1, 'Enter at least one earning or deduction').max(50, 'At most 50 components'),
});

export const payrollFormSchema = z
  .object({
    periodStart: z.string().regex(DATE, 'Enter the first day of the pay period'),
    periodEnd: z.string().regex(DATE, 'Enter the last day of the pay period'),
    payDate: z.string().regex(DATE, 'Enter the pay date'),
    expenseAccountId: z.string().min(1, 'Choose the salary expense account'),
    payableAccountId: z.string().min(1, 'Choose the liability account for net pay owed'),
    deductionsAccountId: z.string(),
    notes: z.string().trim().max(2000, 'At most 2000 characters'),
    lines: z.array(payrollLineSchema).min(1, 'Add at least one employee').max(500, 'At most 500 employees in one run'),
  })
  .superRefine((v, ctx) => {
    // The backend's rules (payroll.service prepare), shown before saving.
    if (DATE.test(v.periodStart) && DATE.test(v.periodEnd) && v.periodEnd < v.periodStart) ctx.addIssue({ code: 'custom', path: ['periodEnd'], message: 'The period cannot end before it starts' });
    const previews = v.lines.map((l) => previewPay(l.components));
    previews.forEach((p, i) => {
      if (p.negative) ctx.addIssue({ code: 'custom', path: ['lines', i, 'components'], message: 'Deductions are more than earnings; net pay cannot be negative' });
    });
    const anyDeduction = previews.some((p) => p.deductions !== '0.00');
    if (anyDeduction && !v.deductionsAccountId) ctx.addIssue({ code: 'custom', path: ['deductionsAccountId'], message: 'Choose the liability account the deductions are credited to' });
    if (v.deductionsAccountId && v.deductionsAccountId === v.payableAccountId) {
      ctx.addIssue({ code: 'custom', path: ['deductionsAccountId'], message: 'Use a separate account for deductions, not the net pay account' });
    }
  });

export type PayrollFormValues = z.infer<typeof payrollFormSchema>;
export type PayrollLineValue = PayrollFormValues['lines'][number];

const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const parseIso = (s: string): Date | null => {
  const d = parse(s, 'yyyy-MM-dd', new Date());
  return isValid(d) ? d : null;
};

/** The calendar month containing `today`, paid on its last day (a starting point the user changes freely). */
export function monthPeriod(today: Date): Pick<PayrollFormValues, 'periodStart' | 'periodEnd' | 'payDate'> {
  const start = startOfMonth(today);
  const end = endOfMonth(today);
  return { periodStart: iso(start), periodEnd: iso(end), payDate: iso(end) };
}

/**
 * The period after a previous run: the next calendar month when the previous
 * period was a whole month, otherwise each date a month later (month ends
 * clamped). The pay date moves by a month too.
 */
export function periodAfter(prev: { periodStart: string; periodEnd: string; payDate: string }): Pick<PayrollFormValues, 'periodStart' | 'periodEnd' | 'payDate'> {
  const start = parseIso(prev.periodStart);
  const end = parseIso(prev.periodEnd);
  const pay = parseIso(prev.payDate);
  if (!start || !end || !pay) return monthPeriod(new Date());
  const wholeMonth = start.getDate() === 1 && iso(end) === iso(endOfMonth(start));
  const payWasMonthEnd = iso(pay) === iso(endOfMonth(pay));
  const nextPay = payWasMonthEnd ? endOfMonth(addMonths(pay, 1)) : addMonths(pay, 1);
  if (wholeMonth) {
    const nextStart = startOfMonth(addMonths(start, 1));
    return { periodStart: iso(nextStart), periodEnd: iso(endOfMonth(nextStart)), payDate: iso(nextPay) };
  }
  return { periodStart: iso(addMonths(start, 1)), periodEnd: iso(addMonths(end, 1)), payDate: iso(nextPay) };
}

export function emptyPayrollForm(today: Date, defaults: PayrollDefaults | undefined): PayrollFormValues {
  return {
    ...monthPeriod(today),
    expenseAccountId: defaults?.suggested.expenseAccountId ?? '',
    payableAccountId: defaults?.suggested.payableAccountId ?? '',
    deductionsAccountId: defaults?.suggested.deductionsAccountId ?? '',
    notes: '',
    lines: [],
  };
}

export function runToForm(r: PayrollRun): PayrollFormValues {
  return {
    periodStart: r.periodStart,
    periodEnd: r.periodEnd,
    payDate: r.payDate,
    expenseAccountId: r.expenseAccount.id,
    payableAccountId: r.payableAccount.id,
    deductionsAccountId: r.deductionsAccount?.id ?? '',
    notes: r.notes ?? '',
    lines: r.lines.map((l) => ({ employeeId: l.employee.id, employeeName: l.employee.displayName, employeeNumber: l.employee.employeeNumber, components: componentsToForm(l.components) })),
  };
}

type DefaultEmployee = PayrollDefaults['employees'][number];

/** A run line for an employee, filled with their standing pay (or an empty Basic row). */
export function lineFor(e: DefaultEmployee): PayrollLineValue {
  return {
    employeeId: e.id,
    employeeName: e.displayName,
    employeeNumber: e.employeeNumber,
    components: e.components.length > 0 ? componentsToForm(e.components) : [{ kind: 'earning', name: 'Basic', amount: '', pfWage: false }],
  };
}

/** "Load active employees": adds every active employee not yet on the run, with their standing pay. */
export function addActiveEmployees(lines: readonly PayrollLineValue[], employees: readonly DefaultEmployee[]): { lines: PayrollLineValue[]; added: number } {
  const have = new Set(lines.map((l) => l.employeeId));
  const extra = employees.filter((e) => !have.has(e.id)).map(lineFor);
  return { lines: [...lines, ...extra], added: extra.length };
}

/**
 * "Copy from the last run": the previous run's employees and figures, for the
 * period after it. Employees no longer active are left out (and counted).
 */
export function copyFromRun(prev: PayrollRun, active: readonly DefaultEmployee[]): { values: Pick<PayrollFormValues, 'periodStart' | 'periodEnd' | 'payDate' | 'expenseAccountId' | 'payableAccountId' | 'deductionsAccountId' | 'lines'>; skipped: number } {
  const activeIds = new Set(active.map((e) => e.id));
  const kept = prev.lines.filter((l) => activeIds.has(l.employee.id));
  return {
    values: {
      ...periodAfter(prev),
      expenseAccountId: prev.expenseAccount.id,
      payableAccountId: prev.payableAccount.id,
      deductionsAccountId: prev.deductionsAccount?.id ?? '',
      lines: kept.map((l) => ({ employeeId: l.employee.id, employeeName: l.employee.displayName, employeeNumber: l.employee.employeeNumber, components: componentsToForm(l.components) })),
    },
    skipped: prev.lines.length - kept.length,
  };
}

const nul = (v: string) => (v.trim() === '' ? null : v.trim());

/** Form → the backend's create body (also the update body, plus `version`). */
export function payrollFormToBody(v: PayrollFormValues): PayrollCreateBody {
  return {
    periodStart: v.periodStart,
    periodEnd: v.periodEnd,
    payDate: v.payDate,
    expenseAccountId: v.expenseAccountId,
    payableAccountId: v.payableAccountId,
    deductionsAccountId: v.deductionsAccountId || null,
    notes: nul(v.notes),
    lines: v.lines.map((l) => ({ employeeId: l.employeeId, components: componentsToBody(l.components) })),
  };
}
