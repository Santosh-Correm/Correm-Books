import { describe, expect, it } from 'vitest';
import { PostingRuleError, normalisePostingLines, reversedLines } from '../../src/modules/accounting/domain/posting-rules.js';
import { TYPE_OF_SUBTYPE, DEFAULT_CHART, SYSTEM_ACCOUNT_KEYS, DEBIT_NORMAL } from '../../src/modules/accounting/constants/chart-of-accounts.js';
import { planAllocations, settle } from '../../src/modules/shared/settlement.js';
import { dec } from '../../src/common/money/money.js';

const ruleOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof PostingRuleError ? e.rule : (e as { details?: { rule?: string } }).details?.rule ?? (e as Error).message;
  }
  return 'no error';
};

describe('posting rules (double entry)', () => {
  it('accepts a balanced posting and drops zero lines (e.g. 0% tax)', () => {
    const r = normalisePostingLines([{ debit: '59000.00' }, { credit: '50000' }, { credit: '4500.00' }, { credit: '4500' }, { credit: '0' }, { debit: '' }]);
    expect(r.lines).toHaveLength(4);
    expect(r.total.toString()).toBe('59000');
    expect(r.lines.map((l) => l.originalIndex)).toEqual([0, 1, 2, 3]);
  });

  it('refuses an unbalanced posting', () => {
    expect(ruleOf(() => normalisePostingLines([{ debit: '100.00' }, { credit: '99.99' }]))).toBe('unbalanced');
  });

  it('refuses a line with both a debit and a credit', () => {
    expect(ruleOf(() => normalisePostingLines([{ debit: '10', credit: '10' }, { credit: '10' }, { debit: '10' }]))).toBe('two_sided_line');
  });

  it('refuses negative amounts and sub-paise precision', () => {
    expect(ruleOf(() => normalisePostingLines([{ debit: '-10' }, { credit: '-10' }]))).toBe('invalid_amount');
    expect(ruleOf(() => normalisePostingLines([{ debit: '10.001' }, { credit: '10.001' }]))).toBe('invalid_amount');
  });

  it('needs at least two non-zero lines', () => {
    expect(ruleOf(() => normalisePostingLines([{ debit: '0' }, { credit: '0' }]))).toBe('too_few_lines');
    expect(ruleOf(() => normalisePostingLines([{ debit: '5' }]))).toBe('too_few_lines');
  });

  it('a reversal swaps every debit and credit', () => {
    expect(reversedLines([{ debit: '100.00', credit: '0.00', a: 1 }, { debit: '0.00', credit: '100.00', a: 2 }])).toEqual([
      { debit: '0.00', credit: '100.00', a: 1 },
      { debit: '100.00', credit: '0.00', a: 2 },
    ]);
  });
});

describe('default chart of accounts', () => {
  it('has every system account exactly once and consistent types', () => {
    const keys = DEFAULT_CHART.flatMap((a) => (a.systemKey ? [a.systemKey] : []));
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual([...SYSTEM_ACCOUNT_KEYS].sort());
    const codes = DEFAULT_CHART.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const a of DEFAULT_CHART) expect(TYPE_OF_SUBTYPE[a.subtype]).toBeDefined();
  });

  it('assets and expenses are debit-normal; the rest credit-normal', () => {
    expect([...DEBIT_NORMAL].sort()).toEqual(['asset', 'expense']);
  });
});

describe('payment allocation rules', () => {
  it('orders allocations by document id (deadlock-free locking) and totals them', () => {
    const plan = planAllocations(
      [
        { documentId: 'b', amount: '10.00' },
        { documentId: 'a', amount: '5.50' },
      ],
      { amount: '20.00', amountApplied: '0.00' },
    );
    expect(plan.ordered.map((a) => a.documentId)).toEqual(['a', 'b']);
    expect(plan.total.toString()).toBe('15.5');
  });

  it('refuses over-allocation, duplicates and non-positive or sub-paise amounts', () => {
    const pay = { amount: '100.00', amountApplied: '60.00' };
    expect(ruleOf(() => planAllocations([{ documentId: 'a', amount: '40.01' }], pay))).toBe('over_allocation');
    expect(ruleOf(() => planAllocations([{ documentId: 'a', amount: '40.00' }], pay))).toBe('no error');
    expect(ruleOf(() => planAllocations([{ documentId: 'a', amount: '1' }, { documentId: 'a', amount: '1' }], pay))).toBe('duplicate_allocation');
    expect(ruleOf(() => planAllocations([{ documentId: 'a', amount: '0' }], pay))).toBe('allocation_amount');
    expect(ruleOf(() => planAllocations([{ documentId: 'a', amount: '1.005' }], pay))).toBe('allocation_amount');
  });

  it('settles a document and never lets the balance go negative', () => {
    const doc = { number: 'INV-1', total: '1000.00', amountPaid: '400.00', balanceDue: '600.00' };
    const r = settle(doc, dec('600'));
    expect([r.paid.toString(), r.balance.toString()]).toEqual(['1000', '0']);
    expect(ruleOf(() => settle(doc, dec('600.01')))).toBe('over_allocation');
    expect(settle(doc, dec('-400')).balance.toString()).toBe('1000');
    expect(() => settle(doc, dec('-400.01'))).toThrow();
  });
});
