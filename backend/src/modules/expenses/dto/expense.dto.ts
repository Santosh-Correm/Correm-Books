import { fromDbDate, money, plainOrNull } from '../../../common/utils/db-values.js';
import type { Expense } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import type { ExpenseFull } from '../repositories/expense.repository.js';

const Party = z.object({ id: z.string(), displayName: z.string() }).nullable();

export const ExpenseSummaryDto = z
  .object({
    id: z.string(), expenseNumber: z.string(), expenseDate: z.string(), status: z.string(), paidBy: z.string(),
    employeeName: z.string().nullable(), vendor: Party, customer: Party, billable: z.boolean(), reference: z.string().nullable(),
    total: z.string(), version: z.number(),
  })
  .openapi('ExpenseSummary');

export const ExpenseDto = ExpenseSummaryDto.extend({
  paidThroughAccountId: z.string().nullable(), sourceOfSupply: z.string().nullable(), supplyType: z.string(), taxInclusive: z.boolean(),
  subTotal: z.string(), taxableTotal: z.string(), cgstTotal: z.string(), sgstTotal: z.string(), igstTotal: z.string(), taxTotal: z.string(), roundOff: z.string(),
  notes: z.string().nullable(),
  submittedAt: z.string().nullable(), submittedBy: z.string().nullable(), approvedAt: z.string().nullable(), approvedBy: z.string().nullable(),
  rejectedAt: z.string().nullable(), rejectionReason: z.string().nullable(),
  reimbursement: z.object({ date: z.string(), paidFromAccountId: z.string().nullable(), reference: z.string().nullable() }).nullable(),
  voidedAt: z.string().nullable(), voidReason: z.string().nullable(),
  lines: z.array(z.object({
    lineNumber: z.number(), accountId: z.string(), description: z.string(), hsnSac: z.string().nullable(), amount: z.string(),
    taxRateId: z.string().nullable(), taxRatePercent: z.string().nullable(),
    taxableAmount: z.string(), cgstAmount: z.string(), sgstAmount: z.string(), igstAmount: z.string(), totalAmount: z.string(),
  })),
}).openapi('Expense');

type WithParties = Expense & { vendor: { id: string; displayName: string } | null; customer: { id: string; displayName: string } | null };

export function toExpenseSummaryDto(e: WithParties): z.output<typeof ExpenseSummaryDto> {
  return {
    id: e.id, expenseNumber: e.expenseNumber, expenseDate: fromDbDate(e.expenseDate), status: e.status, paidBy: e.paidBy, employeeName: e.employeeName,
    vendor: e.vendor, customer: e.customer, billable: e.billable, reference: e.reference, total: money(e.total), version: e.version,
  };
}

export function toExpenseDto(e: ExpenseFull): z.output<typeof ExpenseDto> {
  return {
    ...toExpenseSummaryDto(e),
    paidThroughAccountId: e.paidThroughAccountId, sourceOfSupply: e.sourceOfSupply, supplyType: e.supplyType, taxInclusive: e.taxInclusive,
    subTotal: money(e.subTotal), taxableTotal: money(e.taxableTotal), cgstTotal: money(e.cgstTotal), sgstTotal: money(e.sgstTotal), igstTotal: money(e.igstTotal),
    taxTotal: money(e.taxTotal), roundOff: money(e.roundOff), notes: e.notes,
    submittedAt: e.submittedAt?.toISOString() ?? null, submittedBy: e.submittedBy, approvedAt: e.approvedAt?.toISOString() ?? null, approvedBy: e.approvedBy,
    rejectedAt: e.rejectedAt?.toISOString() ?? null, rejectionReason: e.rejectionReason,
    reimbursement: e.reimbursementDate ? { date: fromDbDate(e.reimbursementDate), paidFromAccountId: e.reimbursedFromAccountId, reference: e.reimbursementReference } : null,
    voidedAt: e.voidedAt?.toISOString() ?? null, voidReason: e.voidReason,
    lines: e.lines.map((l) => ({
      lineNumber: l.lineNumber, accountId: l.accountId, description: l.description, hsnSac: l.hsnSac, amount: money(l.amount),
      taxRateId: l.taxRateId, taxRatePercent: plainOrNull(l.taxRatePercent),
      taxableAmount: money(l.taxableAmount), cgstAmount: money(l.cgstAmount), sgstAmount: money(l.sgstAmount), igstAmount: money(l.igstAmount), totalAmount: money(l.totalAmount),
    })),
  };
}
