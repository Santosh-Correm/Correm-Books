import { IsoDate, Money, Percent, PositiveMoney } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { PlaceOfSupplySchema } from '../../gst/index.js';

const Rate = Percent.nullable().openapi({ description: 'Percentage you entered (0–100, up to 4 decimals); null when not entered', example: null });
const AccountId = z.uuid().nullable();

export const ProfessionalTaxSlabBody = z
  .object({
    stateCode: PlaceOfSupplySchema.openapi({ description: 'GST state code the slab applies to (the employee\'s work location state)' }),
    minMonthlyGross: Money.openapi({ description: 'Lowest monthly gross pay of the slab (inclusive)', example: '0' }),
    maxMonthlyGross: Money.nullable().optional().openapi({ description: 'Highest monthly gross pay of the slab (inclusive); null for no upper bound', example: null }),
    monthlyAmount: Money.openapi({ description: 'Professional tax deducted each month for a gross in this slab, as you entered it', example: '0' }),
    specialMonth: z.number().int().min(1, 'Month 1 to 12.').max(12, 'Month 1 to 12.').nullable().optional().openapi({ description: 'Month (1–12) in which specialAmount is deducted instead' }),
    specialAmount: Money.nullable().optional().openapi({ description: 'Amount deducted in the special month' }),
  })
  .strict()
  .refine((s) => (s.specialMonth ?? null) === null || (s.specialAmount ?? null) !== null, { message: 'Enter the amount for the special month.', path: ['specialAmount'] })
  .refine((s) => (s.specialAmount ?? null) === null || (s.specialMonth ?? null) !== null, { message: 'Choose the month the special amount is deducted in.', path: ['specialMonth'] });
export type ProfessionalTaxSlabBodyInput = z.output<typeof ProfessionalTaxSlabBody>;

/**
 * The whole statutory settings of the organisation (PUT replaces them, slabs included).
 * Nothing is pre-filled: every rate, ceiling, limit and slab is the organisation's own.
 */
export const StatutorySettingsBody = z
  .object({
    version: z.number().int().min(0).openapi({ description: 'Version being replaced (0 when the settings were never saved)' }),
    pfEnabled: z.boolean(),
    pfEmployeeRate: Rate,
    pfEmployerRate: Rate,
    pfWageCeiling: PositiveMoney.nullable().openapi({ description: 'Monthly PF wages above this are not counted; null for no ceiling' }),
    esiEnabled: z.boolean(),
    esiEmployeeRate: Rate,
    esiEmployerRate: Rate,
    esiWageLimit: PositiveMoney.nullable().openapi({ description: 'Employees whose monthly gross is above this are not covered; null for no limit' }),
    ptEnabled: z.boolean(),
    tdsEnabled: z.boolean(),
    pfPayableAccountId: AccountId.openapi({ description: 'Other current liability credited with employee and employer PF' }),
    esiPayableAccountId: AccountId.openapi({ description: 'Other current liability credited with employee and employer ESI' }),
    ptPayableAccountId: AccountId.openapi({ description: 'Other current liability credited with professional tax withheld' }),
    tdsPayableAccountId: AccountId.openapi({ description: 'Other current liability credited with TDS on salary; null uses the system TDS Payable account' }),
    employerContributionAccountId: AccountId.openapi({ description: 'Expense account debited with the employer PF and ESI contributions' }),
    ptSlabs: z.array(ProfessionalTaxSlabBody).max(200, 'At most 200 slabs.').openapi({ description: 'Every professional tax slab, per state in ascending order (replaces the stored list)' }),
    confirm: z
      .boolean()
      .optional()
      .openapi({ description: 'Required (true) whenever anything stays switched on: you confirm the rates, ceilings and slabs are your organisation\'s own and checked by you or your tax adviser. Records who confirmed and when.' }),
  })
  .strict();
export type StatutorySettingsInput = z.output<typeof StatutorySettingsBody>;

export const StatutorySummaryQuery = z
  .object({
    from: IsoDate.openapi({ description: 'First period end date to include' }),
    to: IsoDate.openapi({ description: 'Last period end date to include' }),
  })
  .strict();
export type StatutorySummaryInput = z.output<typeof StatutorySummaryQuery>;

export const PayrollRecalculateBody = z.object({ version: z.number().int().min(1) }).strict();
