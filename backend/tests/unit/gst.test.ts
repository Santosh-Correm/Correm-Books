import { describe, expect, it } from 'vitest';
import { gstinCheckCharacter, gstinProblem, isValidPan, isPlaceOfSupply } from '../../src/modules/gst/domain/gst-identifiers.js';
import { calculateTaxDocument, supplyTypeOf, TaxCalculationError } from '../../src/modules/gst/domain/tax-calculator.js';

/** Builds a structurally valid GSTIN with a correct check character. */
const gstin = (state: string, pan: string, entity = '1') => {
  const first14 = `${state}${pan}${entity}Z`;
  return first14 + gstinCheckCharacter(first14);
};

describe('GSTIN and PAN', () => {
  it('accepts a well-formed GSTIN with the right check character', () => {
    expect(gstinProblem(gstin('27', 'AAPFU0939F'))).toBeNull();
    expect(gstinProblem(gstin('29', 'ABCPE1234F', '2'))).toBeNull();
  });

  it('rejects a wrong check character, state, PAN or format', () => {
    const good = gstin('27', 'AAPFU0939F');
    const wrongCheck = good.slice(0, 14) + (good.endsWith('A') ? 'B' : 'A');
    expect(gstinProblem(wrongCheck)).toBe('checksum');
    expect(gstinProblem(gstin('00', 'AAPFU0939F'))).toBe('state');
    expect(gstinProblem(gstin('97', 'AAPFU0939F'))).toBe('state');
    expect(gstinProblem(gstin('27', 'AAPXU0939F'))).toBe('pan');
    expect(gstinProblem('27aapfu0939f1zv')).toBe('format');
    expect(gstinProblem('27AAPFU0939F1Z')).toBe('format');
  });

  it('validates PAN holder type and shape', () => {
    expect(isValidPan('AAPFU0939F')).toBe(true);
    expect(isValidPan('ABCPE1234F')).toBe(true);
    expect(isValidPan('ABCXE1234F')).toBe(false);
    expect(isValidPan('ABCPE1234')).toBe(false);
  });

  it('knows which state codes can be a place of supply', () => {
    expect(isPlaceOfSupply('27')).toBe(true);
    expect(isPlaceOfSupply('96')).toBe(true);
    expect(isPlaceOfSupply('28')).toBe(false);
    expect(isPlaceOfSupply('99')).toBe(false);
  });
});

describe('tax calculation', () => {
  it('the reference example: ₹50,000 at 18% within the state is CGST 4,500 + SGST 4,500 = ₹59,000', () => {
    const r = calculateTaxDocument([{ quantity: '1', rate: '50000', taxRatePercent: '18' }], { supplyType: 'intra_state' });
    expect(r).toMatchObject({ taxableTotal: '50000.00', cgstTotal: '4500.00', sgstTotal: '4500.00', igstTotal: '0.00', taxTotal: '9000.00', total: '59000.00' });
  });

  it('inter-state supplies carry IGST at the full rate', () => {
    const r = calculateTaxDocument([{ quantity: '1', rate: '50000', taxRatePercent: '18' }], { supplyType: 'inter_state' });
    expect(r).toMatchObject({ cgstTotal: '0.00', sgstTotal: '0.00', igstTotal: '9000.00', total: '59000.00' });
  });

  it('decides intra/inter from the supplier state and the place of supply', () => {
    expect(supplyTypeOf('27', '27')).toBe('intra_state');
    expect(supplyTypeOf('27', '29')).toBe('inter_state');
    expect(supplyTypeOf(null, '27')).toBe('inter_state');
  });

  it('applies percentage and amount discounts before tax, per line, in paise', () => {
    const r = calculateTaxDocument(
      [
        { quantity: '3', rate: '333.33', discount: { type: 'percent', value: '10' }, taxRatePercent: '5' },
        { quantity: '2', rate: '100', discount: { type: 'amount', value: '15.50' }, taxRatePercent: null },
      ],
      { supplyType: 'intra_state' },
    );
    // 999.99 − 100.00 (10% rounded) = 899.99; 2.5% = 22.49975 → 22.50 each half.
    expect(r.lines[0]).toEqual({ gross: '999.99', discount: '100.00', taxable: '899.99', cgst: '22.50', sgst: '22.50', igst: '0.00', tax: '45.00', total: '944.99' });
    expect(r.lines[1]).toMatchObject({ taxable: '184.50', tax: '0.00', total: '184.50' });
    expect(r).toMatchObject({ subTotal: '1199.99', discountTotal: '115.50', taxableTotal: '1084.49', taxTotal: '45.00', total: '1129.49' });
  });

  it('tax-inclusive prices: taxable + tax equals the entered amount exactly, CGST = SGST', () => {
    for (const amount of ['1180', '999.99', '0.01', '12345.67']) {
      const r = calculateTaxDocument([{ quantity: '1', rate: amount, taxRatePercent: '18' }], { supplyType: 'intra_state', taxInclusive: true });
      expect(r.total).toBe(Number(amount).toFixed(2));
      expect(r.cgstTotal).toBe(r.sgstTotal);
    }
    const r = calculateTaxDocument([{ quantity: '1', rate: '1180', taxRatePercent: '18' }], { supplyType: 'inter_state', taxInclusive: true });
    expect(r).toMatchObject({ taxableTotal: '1000.00', igstTotal: '180.00', total: '1180.00' });
  });

  it('rounds the total to the rupee only when asked, and reports the round-off', () => {
    const lines = [{ quantity: '1', rate: '100.40', taxRatePercent: '5' }];
    expect(calculateTaxDocument(lines, { supplyType: 'inter_state' })).toMatchObject({ total: '105.42', roundOff: '0.00' });
    expect(calculateTaxDocument(lines, { supplyType: 'inter_state', roundTotalToRupee: true })).toMatchObject({ total: '105.00', roundOff: '-0.42' });
  });

  it('refuses invalid lines with the offending line index', () => {
    const bad = (line: Parameters<typeof calculateTaxDocument>[0][number]) => () => calculateTaxDocument([line], { supplyType: 'intra_state' });
    expect(bad({ quantity: '0', rate: '1', taxRatePercent: null })).toThrow(TaxCalculationError);
    expect(bad({ quantity: '1', rate: '-1', taxRatePercent: null })).toThrow(/Rate/);
    expect(bad({ quantity: '1', rate: '10', discount: { type: 'amount', value: '11' }, taxRatePercent: null })).toThrow(/exceed/);
    expect(bad({ quantity: '1', rate: '10', discount: { type: 'percent', value: '101' }, taxRatePercent: null })).toThrow(/100/);
    expect(() => calculateTaxDocument([], { supplyType: 'intra_state' })).toThrow(/at least one line/);
  });
});
