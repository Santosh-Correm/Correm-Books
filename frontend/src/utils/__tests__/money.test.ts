import { describe, expect, it } from 'vitest';
import { dec, formatMoney, formatPercent, formatQuantity, normaliseAmountInput, sumAmounts, toAmount } from '../money';

describe('money', () => {
  it('formats with Indian grouping from the decimal string', () => {
    expect(formatMoney('1234567.5')).toBe('₹12,34,567.50');
    expect(formatMoney('-1234567.5')).toBe('-₹12,34,567.50');
    expect(formatMoney('999')).toBe('₹999.00');
    expect(formatMoney('0')).toBe('₹0.00');
    expect(formatMoney(null)).toBe('₹0.00');
    expect(formatMoney('1234567.5', { locale: 'en-US', currency: 'USD' })).toBe('$1,234,567.50');
    expect(formatMoney('1000', { symbol: false })).toBe('1,000.00');
  });

  it('never shows negative zero and rounds half up', () => {
    expect(formatMoney('-0.001')).toBe('₹0.00');
    expect(formatMoney('0.005')).toBe('₹0.01');
    expect(formatMoney('2.675')).toBe('₹2.68'); // binary floating point would give 2.67
  });

  it('adds exactly (no floating-point drift)', () => {
    expect(sumAmounts(['0.1', '0.2'])).toBe('0.30');
    expect(sumAmounts(['99999999999.99', '0.01'])).toBe('100000000000.00');
    expect(sumAmounts([null, undefined, ''])).toBe('0.00');
    expect(dec('0.1').plus('0.2').equals('0.3')).toBe(true);
  });

  it('normalises typed amounts and refuses anything else', () => {
    expect(normaliseAmountInput('₹ 1,23,456.5')).toBe('123456.50');
    expect(normaliseAmountInput('12.345')).toBeNull();
    expect(normaliseAmountInput('abc')).toBeNull();
    expect(normaliseAmountInput('1e5')).toBeNull();
  });

  it('formats quantities, percentages and fixed amounts', () => {
    expect(formatQuantity('10.500000')).toBe('10.5');
    expect(formatPercent('18.0000')).toBe('18%');
    expect(toAmount('5')).toBe('5.00');
    expect(toAmount('1.23456', 4)).toBe('1.2346');
  });
});
