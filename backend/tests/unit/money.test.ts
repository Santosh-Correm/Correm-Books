import { describe, expect, it } from 'vitest';
import {
  InvalidAmountError,
  allocate,
  dec,
  formatInr,
  splitIntraStateTax,
  sum,
  toAmountString,
} from '../../src/common/money/money.js';

describe('money: exact decimal arithmetic', () => {
  it('avoids binary floating point errors (0.1 + 0.2)', () => {
    expect(toAmountString(dec('0.1').plus(dec('0.2')))).toBe('0.30');
    expect(toAmountString(sum(['0.1', '0.2', '0.3']))).toBe('0.60');
  });

  it('computes the reference invoice exactly: ₹50,000 + 18% GST = ₹59,000', () => {
    const taxable = dec('50000.00');
    const gst = taxable.times('0.18');
    expect(toAmountString(gst)).toBe('9000.00');
    expect(toAmountString(taxable.plus(gst))).toBe('59000.00');
  });

  it('rounds half up to paise', () => {
    expect(toAmountString(dec('1.005'))).toBe('1.01');
    expect(toAmountString(dec('1.004'))).toBe('1.00');
    expect(toAmountString(dec('-1.005'))).toBe('-1.01');
  });

  it('never renders negative zero', () => {
    expect(toAmountString(dec('-0.001'))).toBe('0.00');
  });

  it('rejects JavaScript numbers and malformed strings', () => {
    expect(() => dec(0.1 as unknown as string)).toThrow(InvalidAmountError);
    expect(() => dec('1e5')).toThrow(InvalidAmountError);
    expect(() => dec('12,000')).toThrow(InvalidAmountError);
    expect(() => dec('01.5')).toThrow(InvalidAmountError);
    expect(() => dec('')).toThrow(InvalidAmountError);
    expect(() => dec('1.1234567')).toThrow(InvalidAmountError);
  });

  it('handles values far beyond Number.MAX_SAFE_INTEGER paise exactly', () => {
    const big = dec('999999999999999.99');
    expect(toAmountString(big.plus(dec('0.01')))).toBe('1000000000000000.00');
  });
});

describe('money: allocation', () => {
  it('splits a total so parts always add back exactly', () => {
    const parts = allocate('100.00', ['1', '1', '1']);
    expect(parts.map((p) => toAmountString(p))).toEqual(['33.34', '33.33', '33.33']);
    expect(toAmountString(sum(parts))).toBe('100.00');
  });

  it('allocates proportionally to weights', () => {
    const parts = allocate('1000.00', ['50000', '25000', '25000']);
    expect(parts.map((p) => toAmountString(p))).toEqual(['500.00', '250.00', '250.00']);
  });

  it('keeps the sum exact for awkward totals and negative totals', () => {
    for (const total of ['0.01', '10.00', '99.99', '-10.00', '-0.05']) {
      const parts = allocate(total, ['3', '7', '11', '13']);
      expect(toAmountString(sum(parts))).toBe(toAmountString(dec(total)));
    }
  });

  it('puts everything on the first part when all weights are zero', () => {
    expect(allocate('5.00', ['0', '0']).map((p) => toAmountString(p))).toEqual(['5.00', '0.00']);
  });

  it('refuses negative weights', () => {
    expect(() => allocate('5.00', ['1', '-1'])).toThrow();
  });
});

describe('money: GST split', () => {
  it('splits intra-state tax into equal CGST and SGST', () => {
    const { cgst, sgst } = splitIntraStateTax('9000.00');
    expect([toAmountString(cgst), toAmountString(sgst)]).toEqual(['4500.00', '4500.00']);
  });

  it('assigns the odd paisa so CGST + SGST equals the total', () => {
    const { cgst, sgst } = splitIntraStateTax('0.05');
    expect(toAmountString(cgst.plus(sgst))).toBe('0.05');
    expect([toAmountString(cgst), toAmountString(sgst)]).toEqual(['0.03', '0.02']);
  });
});

describe('money: Indian formatting', () => {
  it.each([
    ['100000', '₹1,00,000.00'],
    ['59000', '₹59,000.00'],
    ['999', '₹999.00'],
    ['12345678.9', '₹1,23,45,678.90'],
    ['-1250.5', '-₹1,250.50'],
    ['0', '₹0.00'],
  ])('formats %s as %s', (input, expected) => {
    expect(formatInr(input)).toBe(expected);
  });

  it('can omit the symbol and decimals', () => {
    expect(formatInr('100000', { symbol: false, decimals: 0 })).toBe('1,00,000');
  });
});
