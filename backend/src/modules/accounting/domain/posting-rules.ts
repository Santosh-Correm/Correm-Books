import type { Decimal } from '../../../common/money/money.js';
import { ZERO, dec, toAmountString } from '../../../common/money/money.js';

/**
 * Pure double-entry rules for a journal posting (no database access):
 * - every amount is a decimal string with at most 2 decimals (paise);
 * - a line is either a debit or a credit, never both, never negative;
 * - zero lines are dropped (e.g. a 0% tax line), the rest must be ≥ 2;
 * - total debits equal total credits, and the total is greater than zero.
 */
export class PostingRuleError extends Error {
  constructor(
    readonly rule: string,
    message: string,
    readonly lineIndex?: number,
  ) {
    super(message);
    this.name = 'PostingRuleError';
  }
}

const PAISE_RE = /^(0|[1-9]\d{0,14})(\.\d{1,2})?$/;

export interface AmountLine {
  debit?: string | null | undefined;
  credit?: string | null | undefined;
}

export type NormalisedLine<T> = T & { debitAmount: Decimal; creditAmount: Decimal; originalIndex: number };

function amount(value: string | null | undefined, index: number): Decimal {
  if (value === undefined || value === null || value === '') return ZERO;
  if (!PAISE_RE.test(value)) throw new PostingRuleError('invalid_amount', `Line ${String(index + 1)}: amounts must be non-negative with at most 2 decimals.`, index);
  return dec(value);
}

export function normalisePostingLines<T extends AmountLine>(lines: readonly T[]): { lines: NormalisedLine<T>[]; total: Decimal } {
  const kept: NormalisedLine<T>[] = [];
  lines.forEach((line, index) => {
    const debitAmount = amount(line.debit, index);
    const creditAmount = amount(line.credit, index);
    if (debitAmount.gt(0) && creditAmount.gt(0)) {
      throw new PostingRuleError('two_sided_line', `Line ${String(index + 1)}: a line is either a debit or a credit, not both.`, index);
    }
    if (debitAmount.isZero() && creditAmount.isZero()) return;
    kept.push({ ...line, debitAmount, creditAmount, originalIndex: index });
  });
  if (kept.length < 2) throw new PostingRuleError('too_few_lines', 'A journal needs at least two non-zero lines.');
  const debits = kept.reduce<Decimal>((s, l) => s.plus(l.debitAmount), ZERO);
  const credits = kept.reduce<Decimal>((s, l) => s.plus(l.creditAmount), ZERO);
  if (!debits.eq(credits)) {
    throw new PostingRuleError('unbalanced', `Debits (${toAmountString(debits)}) and credits (${toAmountString(credits)}) must be equal.`);
  }
  return { lines: kept, total: debits };
}

/** Lines of the entry that undoes another: every debit becomes a credit and vice versa. */
export function reversedLines<T extends { debit: string; credit: string }>(lines: readonly T[]): (T & { debit: string; credit: string })[] {
  return lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
}
