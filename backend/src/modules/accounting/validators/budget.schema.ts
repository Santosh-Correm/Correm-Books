import { Money, OptionalText } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { BUDGET_PERIODS } from '../domain/budgets.js';

/** Calendar year in which the financial year starts: 2026 = "2026-27" for an April-start organisation. */
const FiscalYear = z.number().int().min(2000).max(2099).openapi({ description: 'Calendar year in which the financial year starts (2026 = 2026-27 for an April start).', example: 2026 });
const FiscalYearQuery = z.coerce.number().int().min(2000).max(2099).openapi({ description: 'Calendar year in which the financial year starts.', example: 2026 });

const BudgetName = z.string().trim().min(1).max(100);
const Period = z.enum(BUDGET_PERIODS).openapi({ description: 'monthly = 12 periods, quarterly = 4, half_yearly = 2, yearly = 1 (period 0 is the first of the financial year).' });

const BudgetLineBody = z
  .object({
    accountId: z.uuid(),
    amounts: z
      .array(Money)
      .min(1)
      .max(12)
      .openapi({ description: 'One amount per period, in order: 12 for monthly, 4 for quarterly, 2 for half-yearly, 1 for yearly.', example: ['10000.00', '10000.00', '12000.00', '12000.00'] }),
  })
  .strict();

export const BudgetListQuery = z.object({ fiscalYear: FiscalYearQuery.optional() });

export const BudgetCreateBody = z
  .object({
    name: BudgetName,
    fiscalYear: FiscalYear,
    period: Period,
    notes: OptionalText(2000),
    lines: z
      .array(BudgetLineBody)
      .min(1, 'Add at least one account.')
      .max(500)
      .openapi({ description: 'Income and expense accounts and/or asset, liability and equity accounts (any subtype), each once.' }),
  })
  .strict();

export const BudgetUpdateBody = z
  .object({
    version: z.number().int().min(1),
    name: BudgetName.optional(),
    fiscalYear: FiscalYear.optional(),
    period: Period.optional().openapi({ description: 'Changing the period needs the lines again, with one amount per new period.' }),
    notes: OptionalText(2000),
    lines: z.array(BudgetLineBody).min(1, 'Add at least one account.').max(500).optional().openapi({ description: 'Replaces every line of the budget when sent.' }),
  })
  .strict();

export const BudgetVsActualsQuery = z.object({
  through: z.coerce
    .number()
    .int()
    .min(0)
    .max(11)
    .optional()
    .openapi({ description: 'Last period (0-based) to include; all periods when left out. E.g. 5 = the first six months of a monthly budget.' }),
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "a,b,c" → distinct ids, in the order given. */
export function splitIds(value: string): string[] {
  return [...new Set(value.split(',').map((x) => x.trim()).filter(Boolean))];
}

const UuidList = z
  .string()
  .trim()
  .min(1)
  .max(20_000)
  .refine((s) => {
    const ids = splitIds(s);
    return ids.length >= 1 && ids.length <= 500 && ids.every((id) => UUID_RE.test(id));
  }, 'Use 1 to 500 account ids separated by commas.')
  .openapi({ description: 'Comma-separated account ids (income, expense, asset, liability or equity accounts).', example: '0190a0c4-0000-7000-8000-000000000001,0190a0c4-0000-7000-8000-000000000002' });

export const BudgetPrefillQuery = z.object({
  fiscalYear: FiscalYearQuery,
  period: Period,
  basis: z.enum(['previous_year_actuals']).default('previous_year_actuals').openapi({ description: 'Where the figures come from: the actuals of the financial year before.' }),
  accountIds: UuidList,
  adjustPercent: z
    .string()
    .trim()
    .regex(/^-?(0|[1-9]\d{0,3})(\.\d{1,2})?$/, 'Use a percentage with up to 2 decimals, e.g. "10" or "-5".')
    .refine((v) => Number(v) >= -100 && Number(v) <= 1000, 'Use a percentage from -100 to 1000.')
    .optional()
    .openapi({ description: 'Increase (or, negative, decrease) every amount by this percentage; applied with exact decimals and rounded to 2 decimals.', example: '10' }),
});

export type BudgetCreateInput = z.output<typeof BudgetCreateBody>;
export type BudgetUpdateInput = z.output<typeof BudgetUpdateBody>;
export type BudgetLineInput = z.output<typeof BudgetLineBody>;
