import { describe, expect, it } from 'vitest';
import { ZERO, dec } from '../../src/common/money/money.js';
import type { PostingLineInput } from '../../src/modules/accounting/index.js';
import { purchasePostingLines } from '../../src/modules/purchases/domain/posting.js';
import { salesPostingLines } from '../../src/modules/sales/domain/posting.js';
import { movesMoney, swapSides } from '../../src/modules/shared/document-posting.js';

const totals = (lines: PostingLineInput[]) => ({
  debit: lines.reduce((s, l) => s.plus(dec(l.debit ?? '0')), ZERO).toFixed(2),
  credit: lines.reduce((s, l) => s.plus(dec(l.credit ?? '0')), ZERO).toFixed(2),
});

const invoice = {
  customerId: 'c1',
  label: 'Invoice INV-1',
  lines: [
    { accountId: 'sales', taxableAmount: '1000.00' },
    { accountId: 'sales', taxableAmount: '500.00' },
    { accountId: 'other-income', taxableAmount: '99.50' },
  ],
  cgstTotal: '143.96',
  sgstTotal: '143.96',
  igstTotal: '0.00',
  roundOff: '0.58',
  total: '1888.00',
};

describe('sales document posting', () => {
  it('balances and groups income per account', () => {
    const lines = salesPostingLines(invoice);
    expect(totals(lines)).toEqual({ debit: '1888.00', credit: '1888.00' });
    expect(lines.filter((l) => l.accountId === 'sales')).toEqual([{ accountId: 'sales', credit: '1500.00' }]);
    expect(lines[0]).toMatchObject({ systemKey: 'accounts_receivable', debit: '1888.00', customerId: 'c1' });
  });

  it('a negative round-off is a debit', () => {
    const lines = salesPostingLines({ ...invoice, roundOff: '-0.42', total: '1887.00' });
    expect(lines.find((l) => l.systemKey === 'round_off')).toEqual({ systemKey: 'round_off', debit: '0.42' });
    // Taxable 1599.50 + tax 287.92 = 1887.42; the 0.42 round-off is itself a debit line.
    expect(totals(lines)).toEqual({ debit: '1887.42', credit: '1887.42' });
  });

  it('a credit note is the exact mirror: every side swapped, still balanced, nothing else changed', () => {
    const original = salesPostingLines(invoice);
    const mirror = swapSides(original);
    expect(totals(mirror)).toEqual({ debit: '1888.00', credit: '1888.00' });
    mirror.forEach((m, i) => {
      const o = original[i];
      expect(m.debit).toBe(o?.credit);
      expect(m.credit).toBe(o?.debit);
      expect({ ...m, debit: undefined, credit: undefined }).toEqual({ ...o, debit: undefined, credit: undefined });
    });
    expect(swapSides(mirror)).toEqual(original);
  });
});

describe('purchase document posting', () => {
  const bill = {
    vendorId: 'v1',
    label: 'Bill 77',
    reverseCharge: false,
    lines: [{ accountId: 'expense', taxableAmount: '1000.00', taxAmount: '180.00' }],
    cgstTotal: '90.00',
    sgstTotal: '90.00',
    igstTotal: '0.00',
    roundOff: '0.00',
    total: '1180.00',
  };

  it('claims input tax when allowed; otherwise the tax is part of the cost', () => {
    const claim = purchasePostingLines(bill, true);
    expect(totals(claim)).toEqual({ debit: '1180.00', credit: '1180.00' });
    expect(claim.find((l) => l.accountId === 'expense')).toEqual({ accountId: 'expense', debit: '1000.00' });
    const noClaim = purchasePostingLines(bill, false);
    expect(totals(noClaim)).toEqual({ debit: '1180.00', credit: '1180.00' });
    expect(noClaim.find((l) => l.accountId === 'expense')).toEqual({ accountId: 'expense', debit: '1180.00' });
    expect(noClaim.some((l) => l.systemKey?.startsWith('input_'))).toBe(false);
  });

  it('reverse charge: tax is both claimed and owed; the vendor total excludes it', () => {
    const lines = purchasePostingLines({ ...bill, reverseCharge: true, total: '1000.00' }, true);
    expect(totals(lines)).toEqual({ debit: '1180.00', credit: '1180.00' });
    expect(lines.filter((l) => l.systemKey === 'reverse_charge_payable').map((l) => l.credit)).toEqual(['90.00', '90.00', '0.00']);
    expect(lines.find((l) => l.systemKey === 'accounts_payable')).toMatchObject({ credit: '1000.00', vendorId: 'v1' });
    expect(totals(swapSides(lines))).toEqual({ debit: '1180.00', credit: '1180.00' });
  });

  it('a zero-value document moves no money', () => {
    const zero = { ...bill, lines: [{ accountId: 'expense', taxableAmount: '0.00', taxAmount: '0.00' }], cgstTotal: '0.00', sgstTotal: '0.00', total: '0.00' };
    expect(movesMoney(purchasePostingLines(zero, true))).toBe(false);
    expect(movesMoney(purchasePostingLines(bill, true))).toBe(true);
  });
});
