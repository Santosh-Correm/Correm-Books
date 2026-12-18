import { z } from 'zod';
import { dec } from '@/utils/money';
import type { StatutorySettings, StatutorySettingsBody } from '../api';
import { AMOUNT, cleanAmount } from './pay-model';

/**
 * The statutory payroll settings form. Nothing is pre-filled: every rate,
 * ceiling, limit and slab is typed by the organisation. These checks mirror the
 * backend's so mistakes show before saving; the backend decides.
 */
const PERCENT = /^(100(\.0{1,4})?|[1-9]?\d(\.\d{1,4})?)$/;
const isAmount = (v: string) => AMOUNT.test(cleanAmount(v));
const isPositive = (v: string) => isAmount(v) && dec(cleanAmount(v)).gt(0);

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;

export const slabSchema = z.object({
  stateCode: z.string(),
  minMonthlyGross: z.string(),
  maxMonthlyGross: z.string(),
  monthlyAmount: z.string(),
  /** '' or '1'–'12'. */
  specialMonth: z.string(),
  specialAmount: z.string(),
});
export type SlabValue = z.infer<typeof slabSchema>;

export const emptySlab = (stateCode = ''): SlabValue => ({ stateCode, minMonthlyGross: '', maxMonthlyGross: '', monthlyAmount: '', specialMonth: '', specialAmount: '' });

export const statutoryFormSchema = z
  .object({
    pfEnabled: z.boolean(),
    pfEmployeeRate: z.string().trim(),
    pfEmployerRate: z.string().trim(),
    pfWageCeiling: z.string().trim(),
    esiEnabled: z.boolean(),
    esiEmployeeRate: z.string().trim(),
    esiEmployerRate: z.string().trim(),
    esiWageLimit: z.string().trim(),
    ptEnabled: z.boolean(),
    tdsEnabled: z.boolean(),
    pfPayableAccountId: z.string(),
    esiPayableAccountId: z.string(),
    ptPayableAccountId: z.string(),
    tdsPayableAccountId: z.string(),
    employerContributionAccountId: z.string(),
    ptSlabs: z.array(slabSchema).max(200, 'At most 200 slabs'),
    confirm: z.boolean(),
  })
  .superRefine((v, ctx) => {
    const issue = (path: (string | number)[], message: string) => { ctx.addIssue({ code: 'custom', path, message }); };
    const rate = (key: 'pfEmployeeRate' | 'pfEmployerRate' | 'esiEmployeeRate' | 'esiEmployerRate', on: boolean, what: string) => {
      const value = v[key];
      if (value === '') { if (on) issue([key], `Enter the ${what}`); return; }
      if (!PERCENT.test(value)) issue([key], 'Enter a percentage from 0 to 100 with up to 4 decimals');
    };
    const limit = (key: 'pfWageCeiling' | 'esiWageLimit', empty: string) => {
      if (v[key] !== '' && !isPositive(v[key])) issue([key], `Enter an amount greater than 0 with up to 2 decimals, or leave it empty for ${empty}`);
    };
    const account = (key: 'pfPayableAccountId' | 'esiPayableAccountId' | 'ptPayableAccountId' | 'tdsPayableAccountId' | 'employerContributionAccountId', on: boolean, message: string) => {
      if (on && v[key] === '') issue([key], message);
    };
    rate('pfEmployeeRate', v.pfEnabled, 'employee PF rate');
    rate('pfEmployerRate', v.pfEnabled, 'employer PF rate');
    rate('esiEmployeeRate', v.esiEnabled, 'employee ESI rate');
    rate('esiEmployerRate', v.esiEnabled, 'employer ESI rate');
    limit('pfWageCeiling', 'no ceiling');
    limit('esiWageLimit', 'no limit');
    account('pfPayableAccountId', v.pfEnabled, 'Choose the PF payable account');
    account('esiPayableAccountId', v.esiEnabled, 'Choose the ESI payable account');
    account('employerContributionAccountId', v.pfEnabled || v.esiEnabled, 'Choose the expense account for the employer PF and ESI contributions');
    account('ptPayableAccountId', v.ptEnabled, 'Choose the professional tax payable account');
    account('tdsPayableAccountId', v.tdsEnabled, 'Choose the TDS payable account');
    if (v.ptEnabled && v.ptSlabs.length === 0) issue(['ptSlabs'], 'Enter at least one professional tax slab, or switch professional tax off');

    v.ptSlabs.forEach((s, i) => {
      if (!/^\d{2}$/.test(s.stateCode)) issue(['ptSlabs', i, 'stateCode'], 'Choose the state');
      if (!isAmount(s.minMonthlyGross)) issue(['ptSlabs', i, 'minMonthlyGross'], 'Enter an amount of 0 or more');
      if (s.maxMonthlyGross !== '') {
        if (!isAmount(s.maxMonthlyGross)) issue(['ptSlabs', i, 'maxMonthlyGross'], 'Enter an amount, or leave it empty for no upper limit');
        else if (isAmount(s.minMonthlyGross) && dec(cleanAmount(s.maxMonthlyGross)).lt(dec(cleanAmount(s.minMonthlyGross)))) issue(['ptSlabs', i, 'maxMonthlyGross'], 'Cannot be below the lower amount');
      }
      if (!isAmount(s.monthlyAmount)) issue(['ptSlabs', i, 'monthlyAmount'], 'Enter an amount of 0 or more');
      if (s.specialMonth !== '' && s.specialAmount === '') issue(['ptSlabs', i, 'specialAmount'], 'Enter the amount for the special month');
      if (s.specialAmount !== '' && !isAmount(s.specialAmount)) issue(['ptSlabs', i, 'specialAmount'], 'Enter an amount of 0 or more');
      if (s.specialAmount !== '' && s.specialMonth === '') issue(['ptSlabs', i, 'specialMonth'], 'Choose the month');
    });

    const anyOn = v.pfEnabled || v.esiEnabled || v.ptEnabled || v.tdsEnabled;
    if (anyOn && !v.confirm) issue(['confirm'], 'Tick the confirmation to save settings with anything switched on');
  });

export type StatutoryFormValues = z.infer<typeof statutoryFormSchema>;

const str = (v: string | null | undefined) => v ?? '';

/** The saved settings as form values. The confirmation always starts unticked. */
export function settingsToForm(s: StatutorySettings): StatutoryFormValues {
  return {
    pfEnabled: s.pfEnabled,
    pfEmployeeRate: str(s.pfEmployeeRate),
    pfEmployerRate: str(s.pfEmployerRate),
    pfWageCeiling: str(s.pfWageCeiling),
    esiEnabled: s.esiEnabled,
    esiEmployeeRate: str(s.esiEmployeeRate),
    esiEmployerRate: str(s.esiEmployerRate),
    esiWageLimit: str(s.esiWageLimit),
    ptEnabled: s.ptEnabled,
    tdsEnabled: s.tdsEnabled,
    pfPayableAccountId: str(s.pfPayableAccountId),
    esiPayableAccountId: str(s.esiPayableAccountId),
    ptPayableAccountId: str(s.ptPayableAccountId),
    tdsPayableAccountId: str(s.tdsPayableAccountId),
    employerContributionAccountId: str(s.employerContributionAccountId),
    ptSlabs: s.ptSlabs.map((x) => ({
      stateCode: x.stateCode,
      minMonthlyGross: x.minMonthlyGross,
      maxMonthlyGross: str(x.maxMonthlyGross),
      monthlyAmount: x.monthlyAmount,
      specialMonth: x.specialMonth === null ? '' : String(x.specialMonth),
      specialAmount: str(x.specialAmount),
    })),
    confirm: false,
  };
}

const orNull = (v: string) => (v.trim() === '' ? null : v.trim());
const amountOrNull = (v: string) => (v.trim() === '' ? null : cleanAmount(v));

/** Form values → the PUT body (empty fields are sent as null; amounts without commas or ₹). */
export function statutoryFormToBody(v: StatutoryFormValues, version: number): StatutorySettingsBody {
  return {
    version,
    pfEnabled: v.pfEnabled,
    pfEmployeeRate: orNull(v.pfEmployeeRate),
    pfEmployerRate: orNull(v.pfEmployerRate),
    pfWageCeiling: amountOrNull(v.pfWageCeiling),
    esiEnabled: v.esiEnabled,
    esiEmployeeRate: orNull(v.esiEmployeeRate),
    esiEmployerRate: orNull(v.esiEmployerRate),
    esiWageLimit: amountOrNull(v.esiWageLimit),
    ptEnabled: v.ptEnabled,
    tdsEnabled: v.tdsEnabled,
    pfPayableAccountId: orNull(v.pfPayableAccountId),
    esiPayableAccountId: orNull(v.esiPayableAccountId),
    ptPayableAccountId: orNull(v.ptPayableAccountId),
    tdsPayableAccountId: orNull(v.tdsPayableAccountId),
    employerContributionAccountId: orNull(v.employerContributionAccountId),
    ptSlabs: v.ptSlabs.map((s) => ({
      stateCode: s.stateCode,
      minMonthlyGross: cleanAmount(s.minMonthlyGross),
      maxMonthlyGross: amountOrNull(s.maxMonthlyGross),
      monthlyAmount: cleanAmount(s.monthlyAmount),
      specialMonth: s.specialMonth === '' ? null : Number(s.specialMonth),
      specialAmount: amountOrNull(s.specialAmount),
    })),
    confirm: v.confirm,
  };
}

/**
 * Slabs ordered as the backend expects them: by state, then by lower amount
 * (each state's slabs ascending). The order within equal keys is kept.
 */
export function sortSlabs(slabs: readonly SlabValue[]): SlabValue[] {
  const lower = (s: SlabValue) => (isAmount(s.minMonthlyGross) ? dec(cleanAmount(s.minMonthlyGross)) : dec('0'));
  return slabs
    .map((s, i) => ({ s, i }))
    .sort((a, b) => a.s.stateCode.localeCompare(b.s.stateCode) || lower(a.s).cmp(lower(b.s)) || a.i - b.i)
    .map((x) => x.s);
}
