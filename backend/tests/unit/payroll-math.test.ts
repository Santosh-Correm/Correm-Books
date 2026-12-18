import { describe, expect, it } from 'vitest';
import { componentName, isNegative, isPositive, payTotals, periodsOverlap, runTotals } from '../../src/modules/employees/domain/payroll-math.js';

describe('manual payroll sums (the only arithmetic payroll does)', () => {
  it('gross = Σ earnings, deductions = Σ deductions, net = gross − deductions, exactly', () => {
    expect(
      payTotals([
        { kind: 'earning', amount: '30000.10' },
        { kind: 'earning', amount: '12000.20' },
        { kind: 'deduction', amount: '1800.05' },
        { kind: 'deduction', amount: '200' },
      ]),
    ).toEqual({ gross: '42000.30', deductions: '2000.05', net: '40000.25' });
  });

  it('never goes through binary floating point (0.1 + 0.2)', () => {
    expect(payTotals([{ kind: 'earning', amount: '0.1' }, { kind: 'earning', amount: '0.2' }])).toEqual({ gross: '0.30', deductions: '0.00', net: '0.30' });
  });

  it('reports a negative net (callers refuse it) and zero runs', () => {
    const t = payTotals([{ kind: 'earning', amount: '100' }, { kind: 'deduction', amount: '100.01' }]);
    expect(t.net).toBe('-0.01');
    expect(isNegative(t.net)).toBe(true);
    expect(isNegative('0.00')).toBe(false);
    expect(isPositive('0.00')).toBe(false);
    expect(payTotals([])).toEqual({ gross: '0.00', deductions: '0.00', net: '0.00' });
  });

  it('adds lines into run totals', () => {
    expect(runTotals([{ gross: '50000.00', deductions: '5000.00', net: '45000.00' }, { gross: '25000.50', deductions: '0.00', net: '25000.50' }])).toEqual({
      gross: '75000.50',
      deductions: '5000.00',
      net: '70000.50',
    });
  });

  it('treats periods as inclusive date ranges', () => {
    expect(periodsOverlap('2026-11-01', '2026-11-30', '2026-11-30', '2026-12-31')).toBe(true);
    expect(periodsOverlap('2026-11-01', '2026-11-30', '2026-12-01', '2026-12-31')).toBe(false);
    expect(periodsOverlap('2026-11-10', '2026-11-20', '2026-11-01', '2026-11-30')).toBe(true);
  });

  it('normalises component names', () => {
    expect(componentName('  House   rent  allowance ')).toBe('House rent allowance');
  });
});
