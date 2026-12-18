import { describe, expect, it } from 'vitest';
import { Decimal } from '../../src/common/money/money.js';
import { NOTHING_RETURNED, returnableOf, returnLineInput } from '../../src/modules/purchases/domain/purchase-returns.js';

const billLine = (over: Record<string, unknown> = {}) => ({
  itemId: null,
  description: 'Steel shelving',
  hsnSac: '9403',
  quantity: '10',
  unit: 'pcs',
  rate: '1000',
  discountType: null,
  discountValue: null,
  discountAmount: '0',
  taxRateId: 'tax-18',
  accountId: 'acc-1',
  ...over,
}) as Parameters<typeof returnLineInput>[0];

const d = (v: string) => new Decimal(v);

describe('purchase returns: returnable quantities', () => {
  it('is billed minus what other returns took, never below zero', () => {
    expect(returnableOf('10', NOTHING_RETURNED).returnable.toString()).toBe('10');
    expect(returnableOf('10', { quantity: d('3.5'), discountAmount: d('0') }).returnable.toString()).toBe('6.5');
    expect(returnableOf('2', { quantity: d('3'), discountAmount: d('0') }).returnable.toString()).toBe('0');
  });
});

describe('purchase returns: line valued as billed', () => {
  it('copies item, description, HSN, unit, rate, tax rate and account; only the quantity changes', () => {
    expect(returnLineInput(billLine(), d('4'), NOTHING_RETURNED)).toEqual({
      itemId: null, description: 'Steel shelving', hsnSac: '9403', quantity: '4', unit: 'pcs', rate: '1000', discountType: null, discountValue: null, taxRateId: 'tax-18', accountId: 'acc-1',
    });
  });

  it('copies a percentage discount as it is', () => {
    const l = returnLineInput(billLine({ discountType: 'percent', discountValue: '10', discountAmount: '1000' }), d('3'), NOTHING_RETURNED);
    expect([l.discountType, l.discountValue]).toEqual(['percent', '10']);
  });

  it('shares a fixed discount by quantity; the last units take exactly what is left', () => {
    const line = billLine({ discountType: 'amount', discountValue: '100', discountAmount: '100' });
    const first = returnLineInput(line, d('3'), NOTHING_RETURNED);
    expect([first.discountType, first.discountValue]).toEqual(['amount', '30.00']);
    // 1 of 3 units of a 100 discount = 33.33; the rest (2 units) takes 66.67, so 100 in total.
    const third = billLine({ quantity: '3', discountType: 'amount', discountValue: '100', discountAmount: '100' });
    expect(returnLineInput(third, d('1'), NOTHING_RETURNED).discountValue).toBe('33.33');
    expect(returnLineInput(third, d('2'), { quantity: d('1'), discountAmount: d('33.33') }).discountValue).toBe('66.67');
  });

  it('never discounts more than other returns left, nor more than the part itself', () => {
    const line = billLine({ quantity: '2', rate: '10', discountType: 'amount', discountValue: '20', discountAmount: '20' });
    // The whole discount went with the first unit already: nothing is left for the second.
    const none = returnLineInput(line, d('1'), { quantity: d('1'), discountAmount: d('20') });
    expect([none.discountType, none.discountValue]).toEqual([null, null]);
    // A part of 1 unit at 10 cannot carry more than 10 of discount.
    expect(returnLineInput(line, d('1'), NOTHING_RETURNED).discountValue).toBe('10.00');
  });
});
