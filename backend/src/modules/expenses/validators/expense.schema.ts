import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate, OptionalText, sortParam } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';

const Amount = z.string().regex(/^(0|[1-9]\d{0,14})(\.\d{1,2})?$/, 'Use an amount with at most 2 decimals.');

export const ExpenseLineBody = z
  .object({
    accountId: z.uuid().openapi({ description: 'Expense category (expense or asset account)' }),
    description: OptionalText(500),
    hsnSac: z.string().trim().regex(/^[0-9]{4}([0-9]{2}){0,2}$/, 'HSN/SAC must be 4, 6 or 8 digits.').optional().nullable(),
    amount: Amount.openapi({ description: 'Amount of the line (before or including tax, per taxInclusive)' }),
    taxRateId: z.uuid().optional().nullable(),
  })
  .strict();

const expenseFields = {
  expenseDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  paidBy: z.enum(['company', 'employee']),
  paidThroughAccountId: z.uuid().optional().nullable().openapi({ description: 'Bank, cash or credit card account (company-paid)' }),
  employeeName: OptionalText(200).openapi({ description: 'Who paid personally and is to be reimbursed (employee-paid)' }),
  vendorId: z.uuid().optional().nullable(),
  customerId: z.uuid().optional().nullable(),
  billable: z.boolean().optional(),
  reference: OptionalText(100),
  sourceOfSupply: PlaceOfSupplySchema.optional().nullable(),
  taxInclusive: z.boolean().optional(),
  notes: OptionalText(2000),
  lines: z.array(ExpenseLineBody).min(1).max(50),
};

export const ExpenseCreateBody = z.object(expenseFields).strict();
export type ExpenseCreateInput = z.output<typeof ExpenseCreateBody>;

export const ExpenseUpdateBody = updateBodyOf(expenseFields);
export type ExpenseUpdateInput = z.output<typeof ExpenseUpdateBody>;

export const ExpenseListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'submitted', 'rejected', 'approved', 'reimbursed', 'void']).optional(),
  paidBy: z.enum(['company', 'employee']).optional(),
  vendorId: z.uuid().optional(),
  customerId: z.uuid().optional(),
  billable: z.enum(['true', 'false']).optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional(),
  sort: sortParam(['expenseDate', 'expenseNumber', 'total'], '-expenseDate'),
});

export const ExpenseVersionBody = z.object({ version: z.number().int().min(1) }).strict();
export const ExpenseReasonBody = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }).strict();
export const ExpenseVoidBody = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export const ReimburseBody = z
  .object({
    reimbursementDate: IsoDate.optional(),
    paidFromAccountId: z.uuid().openapi({ description: 'Bank or cash account the reimbursement is paid from' }),
    reference: OptionalText(100),
  })
  .strict();
