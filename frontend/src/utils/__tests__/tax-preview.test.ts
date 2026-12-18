import { describe, expect, it } from 'vitest';
import { previewDocument, supplyTypeOf } from '../tax-preview';

// The same vectors as the backend's tests/unit/gst.test.ts: the preview must match the saved figures.
describe('tax preview (parity with the backend calculator)', () => {
  it('intra-state 18 % on 50,000 splits into CGST and SGST', () => {
    const r = previewDocument([{ quantity: '1', rate: '50000', taxRatePercent: '18' }], { supplyType: 'intra_state' });
    expect(r).toMatchObject({ taxableTotal: '50000.00', cgstTotal: '4500.00', sgstTotal: '4500.00', igstTotal: '0.00', taxTotal: '9000.00', total: '59000.00', complete: true });
  });

  it('inter-state 18 % on 50,000 is IGST', () => {
    const r = previewDocument([{ quantity: '1', rate: '50000', taxRatePercent: '18' }], { supplyType: 'inter_state' });
    expect(r).toMatchObject({ cgstTotal: '0.00', sgstTotal: '0.00', igstTotal: '9000.00', total: '59000.00' });
  });

  it('decides the supply type from the supplier state and place of supply', () => {
    expect(supplyTypeOf('27', '27')).toBe('intra_state');
    expect(supplyTypeOf('27', '29')).toBe('inter_state');
    expect(supplyTypeOf(null, '27')).toBe('inter_state');
  });

  it('applies percentage and amount discounts before tax, per line, in paise', () => {
    const r = previewDocument(
      [
        { quantity: '3', rate: '333.33', discount: { type: 'percent', value: '10' }, taxRatePercent: '5' },
        { quantity: '2', rate: '100', discount: { type: 'amount', value: '15.50' }, taxRatePercent: null },
      ],
      { supplyType: 'intra_state' },
    );
    expect(r.lines[0]).toEqual({ gross: '999.99', discount: '100.00', taxable: '899.99', cgst: '22.50', sgst: '22.50', igst: '0.00', tax: '45.00', total: '944.99' });
    expect(r.lines[1]).toMatchObject({ taxable: '184.50', tax: '0.00', total: '184.50' });
    expect(r).toMatchObject({ subTotal: '1199.99', discountTotal: '115.50', taxableTotal: '1084.49', taxTotal: '45.00', total: '1129.49' });
  });

  it('tax-inclusive prices: taxable + tax equals the entered amount, CGST = SGST', () => {
    for (const amount of ['1180', '999.99', '0.01', '12345.67']) {
      const r = previewDocument([{ quantity: '1', rate: amount, taxRatePercent: '18' }], { supplyType: 'intra_state', taxInclusive: true });
      expect(r.total).toBe(amount.includes('.') ? amount : `${amount}.00`);
      expect(r.cgstTotal).toBe(r.sgstTotal);
    }
    const r = previewDocument([{ quantity: '1', rate: '1180', taxRatePercent: '18' }], { supplyType: 'inter_state', taxInclusive: true });
    expect(r).toMatchObject({ taxableTotal: '1000.00', igstTotal: '180.00', total: '1180.00' });
  });

  it('rounds the total to the rupee only when asked, and reports the round-off', () => {
    const lines = [{ quantity: '1', rate: '100.40', taxRatePercent: '5' }];
    expect(previewDocument(lines, { supplyType: 'inter_state' })).toMatchObject({ total: '105.42', roundOff: '0.00' });
    expect(previewDocument(lines, { supplyType: 'inter_state', roundTotalToRupee: true })).toMatchObject({ total: '105.00', roundOff: '-0.42' });
  });

  it('marks lines the backend would refuse instead of computing them', () => {
    const bad = (line: Parameters<typeof previewDocument>[0][number]) => previewDocument([line], { supplyType: 'intra_state' });
    expect(bad({ quantity: '0', rate: '1', taxRatePercent: null }).lines[0]?.problem).toMatch(/Quantity/);
    expect(bad({ quantity: '1', rate: '-1', taxRatePercent: null }).lines[0]?.problem).toMatch(/Rate/);
    expect(bad({ quantity: '1', rate: '10', discount: { type: 'amount', value: '11' }, taxRatePercent: null }).lines[0]?.problem).toMatch(/exceed/);
    expect(bad({ quantity: '1', rate: '10', discount: { type: 'percent', value: '101' }, taxRatePercent: null }).lines[0]?.problem).toMatch(/100/);
    expect(bad({ quantity: '', rate: '10', taxRatePercent: null })).toMatchObject({ complete: false });
  });
});
