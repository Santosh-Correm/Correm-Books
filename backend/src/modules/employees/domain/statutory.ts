import { Decimal, dec, toAmountString, ZERO } from '../../../common/money/money.js';

/**
 * Statutory payroll deductions worked out from the ORGANISATION'S OWN settings.
 *
 * Nothing here knows a statutory rate, ceiling, limit or slab: every figure
 * comes from what the organisation entered (and confirmed) in its payroll
 * settings, and TDS on salary is the monthly amount the organisation entered
 * on each employee. CORREM BOOKS never presents the result as compliant.
 *
 * Pure and deterministic: decimal arithmetic only (no floating point).
 */

export type StatutoryCode = 'pf_employee' | 'esi_employee' | 'professional_tax' | 'tds';

export const STATUTORY_CODES: readonly StatutoryCode[] = ['pf_employee', 'esi_employee', 'professional_tax', 'tds'];

/** Names the calculated rows carry on a payroll run. */
export const STATUTORY_NAMES: Readonly<Record<StatutoryCode, string>> = {
  pf_employee: 'Provident fund (employee share)',
  esi_employee: 'ESI (employee share)',
  professional_tax: 'Professional tax',
  tds: 'TDS on salary',
};

/** Shown beside every calculated figure (API, screens, payslips). */
export const STATUTORY_NOTICE = "Calculated from your organisation's payroll settings (rates entered by you). Not verified as statutorily compliant.";

/** The rounding rule, in words. */
export const STATUTORY_ROUNDING = 'PF and ESI are rounded to the nearest rupee (half a rupee rounds up). Professional tax and TDS are the amounts you entered.';

export interface ProfessionalTaxSlabInput {
  stateCode: string;
  minMonthlyGross: string;
  /** Inclusive upper bound; null means no upper bound. */
  maxMonthlyGross: string | null;
  monthlyAmount: string;
  /** Month (1–12) in which specialAmount is deducted instead of monthlyAmount. */
  specialMonth: number | null;
  specialAmount: string | null;
}

export interface StatutoryConfig {
  pf: { enabled: boolean; employeeRate: string | null; employerRate: string | null; wageCeiling: string | null };
  esi: { enabled: boolean; employeeRate: string | null; employerRate: string | null; wageLimit: string | null };
  pt: { enabled: boolean; slabs: readonly ProfessionalTaxSlabInput[] };
  tds: { enabled: boolean };
}

export interface StatutoryEmployee {
  pfApplicable: boolean;
  esiApplicable: boolean;
  ptApplicable: boolean;
  /** Two-digit GST state code of the work location. */
  workState: string | null;
  /** TDS on salary to withhold each month, as entered by the organisation. */
  monthlyTds: string | null;
}

export interface EarningOrDeduction {
  kind: 'earning' | 'deduction';
  amount: string;
  /** Earning counted in PF wages. */
  pfWage?: boolean | undefined;
}

export interface StatutoryDeduction {
  code: StatutoryCode;
  name: string;
  amount: string;
}

export interface StatutoryLineResult {
  /** Σ earnings. */
  gross: string;
  /** Σ earnings marked as PF wages. */
  pfWages: string;
  /** PF wages the rates were applied to (after the ceiling); null when PF did not apply. */
  pfWagesCounted: string | null;
  /** Gross pay ESI was applied to; null when ESI did not apply. */
  esiWages: string | null;
  /** State whose slab gave the professional tax; null when none did. */
  ptStateCode: string | null;
  /** Deductions to add to the line (amounts above zero only), in code order. */
  deductions: StatutoryDeduction[];
  employerPf: string;
  employerEsi: string;
  /** Something the organisation should look at (e.g. no slab for the state). */
  warnings: string[];
  /** Why a deduction did not apply although switched on (for information). */
  notes: string[];
}

export const anyStatutoryEnabled = (c: Pick<StatutoryConfig, 'pf' | 'esi' | 'pt' | 'tds'>): boolean => c.pf.enabled || c.esi.enabled || c.pt.enabled || c.tds.enabled;

/** Nearest rupee, half a rupee rounding up (amounts are never negative here). */
export function roundToRupee(value: Decimal): Decimal {
  return value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
}

const pct = (base: Decimal, rate: string): Decimal => roundToRupee(base.times(dec(rate)).dividedBy(100));
const money = (v: Decimal): string => toAmountString(v);
const rupees = (v: Decimal | string): string => `₹${toAmountString(dec(v))}`;

/** The slab of a state whose range holds the monthly gross (bounds inclusive, null max = open). */
export function findSlab(slabs: readonly ProfessionalTaxSlabInput[], stateCode: string, gross: Decimal): ProfessionalTaxSlabInput | null {
  for (const s of slabs) {
    if (s.stateCode !== stateCode) continue;
    if (gross.lt(dec(s.minMonthlyGross))) continue;
    if (s.maxMonthlyGross !== null && gross.gt(dec(s.maxMonthlyGross))) continue;
    return s;
  }
  return null;
}

/**
 * The statutory deductions and employer contributions of one employee for one
 * run, from the organisation's settings.
 *
 * - PF (switched on, employee covered): employee = round(min(PF wages, ceiling) × employee rate %),
 *   employer = round(min(PF wages, ceiling) × employer rate %); no ceiling entered = no cap.
 * - ESI (switched on, employee covered, gross ≤ wage limit or no limit): round(gross × rate %) each.
 * - Professional tax (switched on, employee covered): the slab of the work state holding the gross;
 *   its special amount when the period ends in its special month. No slab → none, with a warning.
 * - TDS (switched on): the employee's monthly amount, when above zero.
 *
 * `periodEndMonth` is the calendar month (1–12) the pay period ends in.
 */
export function calculateStatutory(components: readonly EarningOrDeduction[], employee: StatutoryEmployee, config: StatutoryConfig, periodEndMonth: number): StatutoryLineResult {
  let gross: Decimal = ZERO;
  let pfWages: Decimal = ZERO;
  for (const c of components) {
    if (c.kind !== 'earning') continue;
    const a = dec(c.amount);
    gross = gross.plus(a);
    if (c.pfWage === true) pfWages = pfWages.plus(a);
  }

  const deductions: StatutoryDeduction[] = [];
  const warnings: string[] = [];
  const notes: string[] = [];
  let employerPf: Decimal = ZERO;
  let employerEsi: Decimal = ZERO;
  let pfWagesCounted: Decimal | null = null;
  let esiWages: Decimal | null = null;
  let ptStateCode: string | null = null;
  const add = (code: StatutoryCode, amount: Decimal) => {
    if (amount.gt(0)) deductions.push({ code, name: STATUTORY_NAMES[code], amount: money(amount) });
  };

  // Provident fund
  if (config.pf.enabled && employee.pfApplicable) {
    if (config.pf.employeeRate === null || config.pf.employerRate === null) {
      warnings.push('PF is switched on but its rates are missing in the payroll settings, so no PF was calculated.');
    } else {
      const ceiling = config.pf.wageCeiling === null ? null : dec(config.pf.wageCeiling);
      const counted = ceiling !== null && pfWages.gt(ceiling) ? ceiling : pfWages;
      pfWagesCounted = counted;
      if (pfWages.isZero()) warnings.push('PF applies to this employee but no earning is marked "Counts toward PF wages", so PF is zero.');
      else if (ceiling !== null && pfWages.gt(ceiling)) notes.push(`PF wages of ${rupees(pfWages)} were capped at the ceiling you entered (${rupees(ceiling)}).`);
      add('pf_employee', pct(counted, config.pf.employeeRate));
      employerPf = pct(counted, config.pf.employerRate);
    }
  }

  // Employees' State Insurance
  if (config.esi.enabled && employee.esiApplicable) {
    if (config.esi.employeeRate === null || config.esi.employerRate === null) {
      warnings.push('ESI is switched on but its rates are missing in the payroll settings, so no ESI was calculated.');
    } else {
      const limit = config.esi.wageLimit === null ? null : dec(config.esi.wageLimit);
      if (limit !== null && gross.gt(limit)) {
        notes.push(`No ESI: gross pay of ${rupees(gross)} is above the ESI wage limit you entered (${rupees(limit)}).`);
      } else {
        esiWages = gross;
        add('esi_employee', pct(gross, config.esi.employeeRate));
        employerEsi = pct(gross, config.esi.employerRate);
      }
    }
  }

  // Professional tax
  if (config.pt.enabled && employee.ptApplicable) {
    if (!employee.workState) {
      warnings.push('Professional tax applies to this employee but no work location state is recorded, so no professional tax was calculated.');
    } else if (!config.pt.slabs.some((s) => s.stateCode === employee.workState)) {
      warnings.push(`No professional tax slabs are entered for state ${employee.workState}, so no professional tax was calculated for this employee.`);
    } else {
      const slab = findSlab(config.pt.slabs, employee.workState, gross);
      if (!slab) {
        warnings.push(`No professional tax slab of state ${employee.workState} covers a monthly gross of ${rupees(gross)}, so no professional tax was calculated.`);
      } else {
        ptStateCode = employee.workState;
        const special = slab.specialMonth !== null && slab.specialAmount !== null && slab.specialMonth === periodEndMonth;
        add('professional_tax', dec(special ? (slab.specialAmount ?? '0') : slab.monthlyAmount));
      }
    }
  }

  // TDS on salary (the organisation's own monthly figure)
  if (config.tds.enabled && employee.monthlyTds !== null) add('tds', dec(employee.monthlyTds));

  return {
    gross: money(gross),
    pfWages: money(pfWages),
    pfWagesCounted: pfWagesCounted === null ? null : money(pfWagesCounted),
    esiWages: esiWages === null ? null : money(esiWages),
    ptStateCode,
    deductions,
    employerPf: money(employerPf),
    employerEsi: money(employerEsi),
    warnings,
    notes,
  };
}

export interface SlabProblem {
  index: number;
  message: string;
}

/**
 * Checks professional tax slabs as entered: within each state, slabs are in
 * ascending order of their lower bound and their (inclusive) ranges do not
 * overlap; only the last slab of a state may be open-ended. Returns the first
 * problem found, or null.
 */
export function slabProblem(slabs: readonly ProfessionalTaxSlabInput[]): SlabProblem | null {
  const lastOf = new Map<string, { index: number; slab: ProfessionalTaxSlabInput }>();
  for (const [index, s] of slabs.entries()) {
    const min = dec(s.minMonthlyGross);
    if (s.maxMonthlyGross !== null && dec(s.maxMonthlyGross).lt(min)) {
      return { index, message: `Slab ${String(index + 1)} (state ${s.stateCode}): the upper bound is below the lower bound.` };
    }
    if ((s.specialMonth === null) !== (s.specialAmount === null)) {
      return { index, message: `Slab ${String(index + 1)} (state ${s.stateCode}): enter both the special month and its amount, or neither.` };
    }
    const prev = lastOf.get(s.stateCode);
    if (prev) {
      const p = prev.slab;
      if (min.lt(dec(p.minMonthlyGross))) {
        return { index, message: `Slab ${String(index + 1)} (state ${s.stateCode}): list each state's slabs from the lowest gross to the highest.` };
      }
      if (p.maxMonthlyGross === null || min.lte(dec(p.maxMonthlyGross))) {
        return { index, message: `Slab ${String(index + 1)} (state ${s.stateCode}) overlaps slab ${String(prev.index + 1)}: each monthly gross may fall in one slab only.` };
      }
    }
    lastOf.set(s.stateCode, { index, slab: s });
  }
  return null;
}
