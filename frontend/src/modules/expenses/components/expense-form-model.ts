import { z } from 'zod';
import { toAmount } from '@/utils/money';
import { todayIso } from '@/utils/dates';
import type { Expense, ExpenseCreateBody } from '../api';

/** Patterns of the backend's expense body (openapi: expenses POST/PUT). */
const AMOUNT = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;
const HSN_SAC = /^$|^[0-9]{4}([0-9]{2}){0,2}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** "1,250.50" or "₹ 1250.5" as typed → "1250.50"-style text the backend accepts (no floats involved). */
export const cleanAmount = (v: string) => v.replace(/[,\s₹]/g, '');

export const expenseLineSchema = z.object({
  accountId: z.string().nullable().refine((v) => !!v, 'Choose a category'),
  accountLabel: z.string().optional(),
  description: z.string().trim().max(500, 'At most 500 characters'),
  hsnSac: z.string().trim().regex(HSN_SAC, 'HSN/SAC is 4, 6 or 8 digits'),
  amount: z.string().refine((v) => AMOUNT.test(cleanAmount(v)), 'Enter an amount with up to 2 decimals'),
  taxRateId: z.string().nullable(),
});

export const expenseFormSchema = z
  .object({
    expenseDate: z.string().regex(DATE, 'Enter the expense date'),
    paidBy: z.enum(['company', 'employee']),
    paidThroughAccountId: z.string().nullable(),
    paidThroughLabel: z.string().optional(),
    employeeName: z.string().trim().max(200, 'At most 200 characters'),
    vendorId: z.string().nullable(),
    vendorLabel: z.string().optional(),
    customerId: z.string().nullable(),
    customerLabel: z.string().optional(),
    billable: z.boolean(),
    reference: z.string().trim().max(100, 'At most 100 characters'),
    sourceOfSupply: z.string(),
    taxInclusive: z.boolean(),
    notes: z.string().trim().max(2000, 'At most 2000 characters'),
    lines: z.array(expenseLineSchema).min(1, 'Add at least one line').max(50, 'At most 50 lines'),
  })
  .superRefine((v, ctx) => {
    // The backend's rules (expense.service prepare), shown before saving.
    if (v.paidBy === 'company' && !v.paidThroughAccountId) ctx.addIssue({ code: 'custom', path: ['paidThroughAccountId'], message: 'Choose the bank, cash or credit card account that paid' });
    if (v.paidBy === 'employee' && !v.employeeName) ctx.addIssue({ code: 'custom', path: ['employeeName'], message: 'Name the employee who paid and is to be reimbursed' });
    if (v.billable && !v.customerId) ctx.addIssue({ code: 'custom', path: ['customerId'], message: 'A billable expense needs the customer it is billed to' });
  });

export type ExpenseFormValues = z.infer<typeof expenseFormSchema>;
export type ExpenseLineValue = ExpenseFormValues['lines'][number];

export const emptyExpenseLine = (): ExpenseLineValue => ({ accountId: null, description: '', hsnSac: '', amount: '', taxRateId: null });

export function emptyExpenseForm(pre: { vendorId?: string | null; vendorLabel?: string | undefined; customerId?: string | null; customerLabel?: string | undefined }): ExpenseFormValues {
  return {
    expenseDate: todayIso(),
    paidBy: 'company',
    paidThroughAccountId: null,
    employeeName: '',
    vendorId: pre.vendorId ?? null,
    vendorLabel: pre.vendorLabel,
    customerId: pre.customerId ?? null,
    customerLabel: pre.customerLabel,
    // Recording an expense for a customer (from the customer's page) usually means billing it on.
    billable: !!pre.customerId,
    reference: '',
    sourceOfSupply: '',
    taxInclusive: false,
    notes: '',
    lines: [emptyExpenseLine()],
  };
}

export function expenseToForm(e: Expense, accountLabel: (id: string | null) => string | undefined): ExpenseFormValues {
  return {
    expenseDate: e.expenseDate,
    paidBy: e.paidBy === 'employee' ? 'employee' : 'company',
    paidThroughAccountId: e.paidThroughAccountId,
    paidThroughLabel: accountLabel(e.paidThroughAccountId),
    employeeName: e.employeeName ?? '',
    vendorId: e.vendor?.id ?? null,
    vendorLabel: e.vendor?.displayName,
    customerId: e.customer?.id ?? null,
    customerLabel: e.customer?.displayName,
    billable: e.billable,
    reference: e.reference ?? '',
    sourceOfSupply: e.sourceOfSupply ?? '',
    taxInclusive: e.taxInclusive,
    notes: e.notes ?? '',
    lines: e.lines.map((l) => ({
      accountId: l.accountId,
      accountLabel: accountLabel(l.accountId),
      description: l.description,
      hsnSac: l.hsnSac ?? '',
      amount: toAmount(l.amount),
      taxRateId: l.taxRateId,
    })),
  };
}

const nul = (v: string) => (v.trim() === '' ? null : v.trim());

/** Form → the backend's create body (also the update body, plus `version`). */
export function formToBody(v: ExpenseFormValues): ExpenseCreateBody {
  return {
    expenseDate: v.expenseDate,
    paidBy: v.paidBy,
    paidThroughAccountId: v.paidBy === 'company' ? v.paidThroughAccountId : null,
    employeeName: v.paidBy === 'employee' ? nul(v.employeeName) : null,
    vendorId: v.vendorId,
    customerId: v.customerId,
    billable: v.customerId ? v.billable : false,
    reference: nul(v.reference),
    sourceOfSupply: nul(v.sourceOfSupply),
    taxInclusive: v.taxInclusive,
    notes: nul(v.notes),
    lines: v.lines.map((l) => ({
      accountId: l.accountId ?? '',
      description: nul(l.description),
      hsnSac: nul(l.hsnSac),
      amount: cleanAmount(l.amount),
      taxRateId: l.taxRateId,
    })),
  };
}

/** Business rules the backend reports without a field path → the form field they concern. */
export const RULE_FIELDS: Record<string, string> = {
  paid_through_required: 'paidThroughAccountId',
  paid_through_not_allowed: 'paidThroughAccountId',
  employee_required: 'employeeName',
  employee_not_allowed: 'employeeName',
  customer_required: 'customerId',
};
