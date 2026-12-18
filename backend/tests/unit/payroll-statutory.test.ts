import { describe, expect, it } from 'vitest';
import { Decimal } from '../../src/common/money/money.js';
import {
  anyStatutoryEnabled, calculateStatutory, findSlab, roundToRupee, slabProblem, STATUTORY_NOTICE,
  type ProfessionalTaxSlabInput, type StatutoryConfig, type StatutoryEmployee,
} from '../../src/modules/employees/domain/statutory.js';

/*
 * Every rate, ceiling, limit and slab below is a FIXTURE chosen to exercise the
 * arithmetic (round numbers, deliberately not any real statutory figure).
 * CORREM BOOKS has no built-in statutory rates.
 */
const OFF: StatutoryConfig = {
  pf: { enabled: false, employeeRate: null, employerRate: null, wageCeiling: null },
  esi: { enabled: false, employeeRate: null, employerRate: null, wageLimit: null },
  pt: { enabled: false, slabs: [] },
  tds: { enabled: false },
};
const slab = (stateCode: string, min: string, max: string | null, amount: string, special?: [number, string]): ProfessionalTaxSlabInput => ({
  stateCode, minMonthlyGross: min, maxMonthlyGross: max, monthlyAmount: amount, specialMonth: special ? special[0] : null, specialAmount: special ? special[1] : null,
});
const SLABS = [slab('91', '0', '9999.99', '0'), slab('91', '10000', '19999.99', '100'), slab('91', '20000', null, '300', [3, '500'])];
const ON: StatutoryConfig = {
  pf: { enabled: true, employeeRate: '10', employerRate: '11', wageCeiling: '20000' },
  esi: { enabled: true, employeeRate: '1', employerRate: '3.5', wageLimit: '25000' },
  pt: { enabled: true, slabs: SLABS },
  tds: { enabled: true },
};
const ALL: StatutoryEmployee = { pfApplicable: true, esiApplicable: true, ptApplicable: true, workState: '91', monthlyTds: '1500.00' };
const NONE: StatutoryEmployee = { pfApplicable: false, esiApplicable: false, ptApplicable: false, workState: '91', monthlyTds: null };
const earn = (amount: string, pfWage = false) => ({ kind: 'earning' as const, amount, pfWage });
const deduct = (amount: string) => ({ kind: 'deduction' as const, amount });
const codes = (r: ReturnType<typeof calculateStatutory>) => Object.fromEntries(r.deductions.map((d) => [d.code, d.amount]));

describe('statutory deductions from the organisation’s own settings', () => {
  it('calculates nothing when nothing is switched on, whatever the employee flags say', () => {
    const r = calculateStatutory([earn('50000', true), deduct('100')], ALL, OFF, 11);
    expect(r.deductions).toEqual([]);
    expect(r).toMatchObject({ gross: '50000.00', pfWages: '50000.00', pfWagesCounted: null, esiWages: null, employerPf: '0.00', employerEsi: '0.00', warnings: [], notes: [] });
    expect(anyStatutoryEnabled(OFF)).toBe(false);
    expect(anyStatutoryEnabled(ON)).toBe(true);
  });

  it('calculates nothing for an employee none of them applies to', () => {
    const r = calculateStatutory([earn('15000', true)], NONE, ON, 11);
    expect(r.deductions).toEqual([]);
    expect(r.employerPf).toBe('0.00');
    expect(r.employerEsi).toBe('0.00');
  });

  it('applies PF rates to PF wages only, below the ceiling', () => {
    const r = calculateStatutory([earn('12000', true), earn('3000')], { ...NONE, pfApplicable: true }, ON, 11);
    expect(r.pfWages).toBe('12000.00');
    expect(r.pfWagesCounted).toBe('12000.00');
    expect(codes(r)).toEqual({ pf_employee: '1200.00' });
    expect(r.employerPf).toBe('1320.00');
    expect(r.notes).toEqual([]);
  });

  it('caps PF wages at the ceiling the organisation entered, and says so', () => {
    const r = calculateStatutory([earn('30000', true), earn('5000', true)], { ...NONE, pfApplicable: true }, ON, 11);
    expect(r.pfWages).toBe('35000.00');
    expect(r.pfWagesCounted).toBe('20000.00');
    expect(codes(r)).toEqual({ pf_employee: '2000.00' });
    expect(r.employerPf).toBe('2200.00');
    expect(r.notes[0]).toMatch(/capped at the ceiling you entered/);
  });

  it('applies no cap when no ceiling is entered', () => {
    const cfg = { ...ON, pf: { ...ON.pf, wageCeiling: null } };
    const r = calculateStatutory([earn('35000', true)], { ...NONE, pfApplicable: true }, cfg, 11);
    expect(r.pfWagesCounted).toBe('35000.00');
    expect(codes(r)).toEqual({ pf_employee: '3500.00' });
    expect(r.employerPf).toBe('3850.00');
  });

  it('warns when PF applies but no earning counts toward PF wages', () => {
    const r = calculateStatutory([earn('30000')], { ...NONE, pfApplicable: true }, ON, 11);
    expect(r.deductions).toEqual([]);
    expect(r.warnings[0]).toMatch(/no earning is marked "Counts toward PF wages"/);
  });

  it('covers ESI up to and including the wage limit, and not above it', () => {
    const esiOnly = { ...NONE, esiApplicable: true };
    const at = calculateStatutory([earn('25000')], esiOnly, ON, 11);
    expect(codes(at)).toEqual({ esi_employee: '250.00' });
    expect(at.employerEsi).toBe('875.00');
    expect(at.esiWages).toBe('25000.00');
    const above = calculateStatutory([earn('25000.01')], esiOnly, ON, 11);
    expect(above.deductions).toEqual([]);
    expect(above.employerEsi).toBe('0.00');
    expect(above.esiWages).toBeNull();
    expect(above.notes[0]).toMatch(/above the ESI wage limit you entered/);
    // No limit entered: everyone covered.
    const noLimit = calculateStatutory([earn('90000')], esiOnly, { ...ON, esi: { ...ON.esi, wageLimit: null } }, 11);
    expect(codes(noLimit)).toEqual({ esi_employee: '900.00' });
  });

  it('rounds PF and ESI to the nearest rupee, half a rupee up', () => {
    expect(roundToRupee(new Decimal('100.49')).toFixed(2)).toBe('100.00');
    expect(roundToRupee(new Decimal('100.5')).toFixed(2)).toBe('101.00');
    expect(roundToRupee(new Decimal('100.51')).toFixed(2)).toBe('101.00');
    const cfg = { ...ON, esi: { ...ON.esi, employeeRate: '0.75', employerRate: '3.25' } };
    // 10066.67 × 0.75% = 75.500025 → 76; × 3.25% = 327.166775 → 327
    const r = calculateStatutory([earn('10066.67')], { ...NONE, esiApplicable: true }, cfg, 11);
    expect(codes(r)).toEqual({ esi_employee: '76.00' });
    expect(r.employerEsi).toBe('327.00');
    // exactly half: 1050 × 10% = 105 (no rounding); 1005 × 10% = 100.5 → 101
    const pf = calculateStatutory([earn('1005', true)], { ...NONE, pfApplicable: true }, ON, 11);
    expect(codes(pf)).toEqual({ pf_employee: '101.00' });
    // 1005 × 11% = 110.55 → 111
    expect(pf.employerPf).toBe('111.00');
  });

  it('picks the professional tax slab holding the gross, bounds inclusive', () => {
    const pt = { ...NONE, ptApplicable: true };
    expect(codes(calculateStatutory([earn('9999.99')], pt, ON, 11))).toEqual({});
    expect(codes(calculateStatutory([earn('10000')], pt, ON, 11))).toEqual({ professional_tax: '100.00' });
    expect(codes(calculateStatutory([earn('19999.99')], pt, ON, 11))).toEqual({ professional_tax: '100.00' });
    const top = calculateStatutory([earn('20000')], pt, ON, 11);
    expect(codes(top)).toEqual({ professional_tax: '300.00' });
    expect(top.ptStateCode).toBe('91');
    expect(codes(calculateStatutory([earn('500000')], pt, ON, 11))).toEqual({ professional_tax: '300.00' });
  });

  it('uses the special amount when the period ends in the special month', () => {
    const pt = { ...NONE, ptApplicable: true };
    expect(codes(calculateStatutory([earn('25000')], pt, ON, 3))).toEqual({ professional_tax: '500.00' });
    expect(codes(calculateStatutory([earn('25000')], pt, ON, 2))).toEqual({ professional_tax: '300.00' });
  });

  it('warns (and deducts nothing) when the work state has no slab, no state is recorded, or a gap is hit', () => {
    const noState = calculateStatutory([earn('25000')], { ...NONE, ptApplicable: true, workState: '92' }, ON, 11);
    expect(noState.deductions).toEqual([]);
    expect(noState.warnings[0]).toMatch(/No professional tax slabs are entered for state 92/);
    const unknown = calculateStatutory([earn('25000')], { ...NONE, ptApplicable: true, workState: null }, ON, 11);
    expect(unknown.warnings[0]).toMatch(/no work location state is recorded/);
    const gap = { ...ON, pt: { enabled: true, slabs: [slab('91', '0', '9999.99', '0'), slab('91', '20000', null, '300')] } };
    const inGap = calculateStatutory([earn('15000')], { ...NONE, ptApplicable: true }, gap, 11);
    expect(inGap.deductions).toEqual([]);
    expect(inGap.warnings[0]).toMatch(/No professional tax slab of state 91 covers a monthly gross of ₹15000.00/);
  });

  it('withholds the monthly TDS entered on the employee, only when TDS is switched on and above zero', () => {
    expect(codes(calculateStatutory([earn('50000')], { ...NONE, monthlyTds: '1500.50' }, ON, 11))).toEqual({ tds: '1500.50' });
    expect(codes(calculateStatutory([earn('50000')], { ...NONE, monthlyTds: '0.00' }, ON, 11))).toEqual({});
    expect(codes(calculateStatutory([earn('50000')], { ...NONE, monthlyTds: null }, ON, 11))).toEqual({});
    expect(codes(calculateStatutory([earn('50000')], { ...NONE, monthlyTds: '1500.50' }, { ...ON, tds: { enabled: false } }, 11))).toEqual({});
  });

  it('puts everything together in code order, ignoring typed deductions', () => {
    const r = calculateStatutory([earn('15000', true), earn('5000'), deduct('700')], ALL, ON, 11);
    expect(r.deductions.map((d) => [d.code, d.name, d.amount])).toEqual([
      ['pf_employee', 'Provident fund (employee share)', '1500.00'],
      ['esi_employee', 'ESI (employee share)', '200.00'],
      ['professional_tax', 'Professional tax', '300.00'],
      ['tds', 'TDS on salary', '1500.00'],
    ]);
    expect(r).toMatchObject({ gross: '20000.00', pfWages: '15000.00', employerPf: '1650.00', employerEsi: '700.00' });
  });

  it('never describes the result as compliant', () => {
    expect(STATUTORY_NOTICE).toBe("Calculated from your organisation's payroll settings (rates entered by you). Not verified as statutorily compliant.");
  });
});

describe('professional tax slabs as entered', () => {
  it('accepts ascending, non-overlapping slabs per state (states may interleave)', () => {
    expect(slabProblem(SLABS)).toBeNull();
    expect(slabProblem([slab('91', '0', '999', '0'), slab('92', '0', null, '50'), slab('91', '1000', null, '100')])).toBeNull();
    expect(slabProblem([])).toBeNull();
  });

  it('refuses overlaps, touching bounds, open slabs that are not last, disorder, inverted ranges and half-entered special months', () => {
    expect(slabProblem([slab('91', '0', '10000', '0'), slab('91', '10000', null, '100')])?.message).toMatch(/overlaps slab 1/);
    expect(slabProblem([slab('91', '0', null, '0'), slab('91', '10000', null, '100')])?.message).toMatch(/overlaps slab 1/);
    expect(slabProblem([slab('91', '10000', null, '100'), slab('91', '0', '9999', '0')])?.message).toMatch(/lowest gross to the highest/);
    expect(slabProblem([slab('91', '500', '100', '0')])?.message).toMatch(/upper bound is below the lower bound/);
    expect(slabProblem([{ ...slab('91', '0', null, '0'), specialMonth: 3 }])?.message).toMatch(/special month and its amount/);
    expect(slabProblem([slab('91', '0', '100', '0'), slab('91', '50', '200', '0')])?.index).toBe(1);
  });

  it('finds the slab for a gross', () => {
    expect(findSlab(SLABS, '91', new Decimal('10000'))?.monthlyAmount).toBe('100');
    expect(findSlab(SLABS, '92', new Decimal('10000'))).toBeNull();
  });
});
