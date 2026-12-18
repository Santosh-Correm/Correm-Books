import { defineEvent } from '../../../events/event-types.js';
import { z } from '../../../openapi/zod.js';

/** Run-level facts only: per-employee pay never leaves the module in an event. */
const run = z.object({
  payrollRunId: z.uuid(),
  payrollNumber: z.string(),
  periodStart: z.string(),
  periodEnd: z.string(),
  payDate: z.string(),
  status: z.string(),
  employeeCount: z.number().int(),
  grossTotal: z.string(),
  deductionsTotal: z.string(),
  netTotal: z.string(),
});

export const PayrollEvents = {
  approved: defineEvent({ eventType: 'employees.payroll_run.approved', eventVersion: 1, aggregateType: 'payroll_run', description: 'A manual payroll run was approved and its salary expense posted to the ledger.', payload: run }),
  paid: defineEvent({ eventType: 'employees.payroll_run.paid', eventVersion: 1, aggregateType: 'payroll_run', description: 'The net pay of a payroll run was paid and the payment posted.', payload: run }),
  voided: defineEvent({ eventType: 'employees.payroll_run.voided', eventVersion: 1, aggregateType: 'payroll_run', description: 'A payroll run was voided; its payment and approval postings were reversed.', payload: run }),
};
