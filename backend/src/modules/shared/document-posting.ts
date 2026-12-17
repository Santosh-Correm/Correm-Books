import { ZERO, dec } from '../../common/money/money.js';
import type { PostingLineInput } from '../accounting/index.js';

/**
 * Turns a document's posting into the posting of its opposite document (credit
 * note for an invoice, vendor credit for a bill): every debit becomes a credit
 * and vice versa, so the two are exact mirrors by construction.
 */
export function swapSides(lines: readonly PostingLineInput[]): PostingLineInput[] {
  return lines.map(({ debit, credit, ...rest }) => ({
    ...rest,
    ...(credit !== undefined ? { debit: credit } : {}),
    ...(debit !== undefined ? { credit: debit } : {}),
  }));
}

/** True when the lines move any money (a zero-value document posts nothing). */
export function movesMoney(lines: readonly PostingLineInput[]): boolean {
  return lines.reduce((s, l) => s.plus(dec(l.debit ?? '0')), ZERO).gt(0);
}
