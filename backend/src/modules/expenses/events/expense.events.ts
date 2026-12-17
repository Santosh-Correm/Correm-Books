import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

const expense = z.object({ expenseId: z.uuid(), expenseNumber: z.string(), total: z.string(), status: z.string(), paidBy: z.string(), customerId: z.uuid().nullable(), billable: z.boolean() });

export const ExpenseEvents = {
  submitted: defineEvent({ eventType: 'expenses.expense.submitted', eventVersion: 1, aggregateType: 'expense', description: 'An expense was submitted for approval.', payload: expense }),
  approved: defineEvent({ eventType: 'expenses.expense.approved', eventVersion: 1, aggregateType: 'expense', description: 'An expense was approved and posted to the ledger.', payload: expense }),
  rejected: defineEvent({ eventType: 'expenses.expense.rejected', eventVersion: 1, aggregateType: 'expense', description: 'A submitted expense was rejected; it can be corrected and resubmitted.', payload: expense }),
  reimbursed: defineEvent({ eventType: 'expenses.expense.reimbursed', eventVersion: 1, aggregateType: 'expense', description: 'An employee-paid expense was reimbursed and the payment posted.', payload: expense }),
  reimbursementVoided: defineEvent({ eventType: 'expenses.expense.reimbursement_voided', eventVersion: 1, aggregateType: 'expense', description: 'The reimbursement of an expense was voided (its posting reversed); the employee is owed again.', payload: expense }),
  voided: defineEvent({ eventType: 'expenses.expense.voided', eventVersion: 1, aggregateType: 'expense', description: 'An approved expense was voided and its posting reversed.', payload: expense }),
};
