import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText, sortParam } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PayComponentBody } from './employee.schema.js';

export const PayrollLineBody = z
  .object({
    employeeId: z.uuid(),
    components: z.array(PayComponentBody).min(1, 'Enter at least one earning or deduction.').max(50),
  })
  .strict();
export type PayrollLineInput = z.output<typeof PayrollLineBody>;

const fields = {
  periodStart: IsoDate.openapi({ description: 'First day of the pay period' }),
  periodEnd: IsoDate.openapi({ description: 'Last day of the pay period (on or after periodStart)' }),
  payDate: IsoDate.openapi({ description: 'Date the salary expense is posted (the journal date at approval)' }),
  expenseAccountId: z.uuid().openapi({ description: 'Expense account debited with gross pay (e.g. Salaries and Employee Wages)' }),
  payableAccountId: z.uuid().openapi({ description: 'Liability account credited with net pay until it is paid' }),
  deductionsAccountId: z.uuid().optional().nullable().openapi({ description: 'Liability account credited with the deductions withheld (required when there are deductions)' }),
  notes: OptionalText(2000),
  lines: z.array(PayrollLineBody).min(1, 'Add at least one employee.').max(500),
};

export const PayrollCreateBody = z.object(fields).strict();
export type PayrollCreateInput = z.output<typeof PayrollCreateBody>;

export const PayrollUpdateBody = updateBodyOf(fields);
export type PayrollUpdateInput = z.output<typeof PayrollUpdateBody>;

export const PayrollListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'approved', 'paid', 'void']).optional(),
  from: IsoDate.optional().openapi({ description: 'Pay date on or after' }),
  to: IsoDate.optional().openapi({ description: 'Pay date on or before' }),
  search: z.string().trim().max(50).optional().openapi({ description: 'Payroll number' }),
  sort: sortParam(['payDate', 'payrollNumber', 'periodStart', 'netTotal'], '-payDate'),
});

export const PayrollVersionBody = z.object({ version: z.number().int().min(1) }).strict();

export const PayrollPayBody = z
  .object({
    version: z.number().int().min(1),
    paymentDate: IsoDate,
    paidThroughAccountId: z.uuid().openapi({ description: 'Bank or cash account the net pay was paid from' }),
    reference: OptionalText(100),
  })
  .strict();
export type PayrollPayInput = z.output<typeof PayrollPayBody>;

export const PayrollVoidBody = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }).strict();

export const EmployeeHistoryQuery = PageQuerySchema;
