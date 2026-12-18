import { describe, expect, it } from 'vitest';
import { quantitiesOf, quantityProblems, returnLinesBody, storedStatus, trimQuantity, type ReturnableLine } from '../return-model';

const line = (n: number, billed: string, returned: string, returnable: string): ReturnableLine => ({
  billLineId: `l${String(n)}`, lineNumber: n, itemId: null, description: `Line ${String(n)}`, hsnSac: null, unit: null, rate: '100.00',
  discountType: null, discountValue: null, taxRatePercent: '18.0000', billed, returned, returnable,
});
const lines = [line(2, '5.000000', '0', '5.000000'), line(1, '10.000000', '4.000000', '6.000000'), line(3, '2.000000', '2.000000', '0')];

describe('return quantities', () => {
  it('accepts up to the returnable quantity and ignores empty lines', () => {
    expect(quantityProblems(lines, { l1: '6', l2: '2.5', l3: '' })).toEqual({});
    expect(quantityProblems(lines, { l1: '6.000001' })).toEqual({ l1: 'At most 6' });
    expect(quantityProblems(lines, { l3: '1' })).toEqual({ l3: 'Nothing left to return on this line' });
    expect(quantityProblems(lines, { l2: '-1', l1: '1.1234567', l3: 'abc' })).toEqual({ l2: expect.any(String), l1: expect.any(String), l3: expect.any(String) });
  });

  it('sends only quantities above zero, in the bill’s line order', () => {
    expect(returnLinesBody(lines, { l2: '1', l1: ' 2.5 ', l3: '0' })).toEqual([{ billLineId: 'l1', quantity: '2.5' }, { billLineId: 'l2', quantity: '1' }]);
    expect(returnLinesBody(lines, {})).toEqual([]);
  });

  it('a saved return fills its edit form; "credited" is a returned return', () => {
    expect(quantitiesOf({ lines: [{ billLineId: 'l1', quantity: '2.500000' }, { billLineId: 'l2', quantity: '3.000000' }] as never })).toEqual({ l1: '2.5', l2: '3' });
    expect(trimQuantity('10')).toBe('10');
    expect(trimQuantity('10.000000')).toBe('10');
    expect(trimQuantity('0.120000')).toBe('0.12');
    expect(storedStatus({ status: 'credited' })).toBe('returned');
    expect(storedStatus({ status: 'draft' })).toBe('draft');
  });
});
