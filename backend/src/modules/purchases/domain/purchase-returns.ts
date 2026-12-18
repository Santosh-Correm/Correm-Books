import { Decimal, toAmountString } from '../../../common/money/money.js';
import type { DocumentLineInput } from '../../shared/document-lines.js';
import { storedLineAsInput, type StoredDocumentLine } from '../../shared/stored-lines.js';

/** What other purchase returns (not void) of the same bill already took back from one bill line. */
export interface ReturnedOnLine {
  quantity: Decimal;
  discountAmount: Decimal;
}

export const NOTHING_RETURNED: ReturnedOnLine = { quantity: new Decimal(0), discountAmount: new Decimal(0) };

/** Billed, already returned (other returns that are not void, drafts included) and still returnable. */
export function returnableOf(billed: { toString(): string }, returned: ReturnedOnLine): { billed: Decimal; returned: Decimal; returnable: Decimal } {
  const b = new Decimal(billed.toString());
  const left = b.minus(returned.quantity);
  return { billed: b, returned: returned.quantity, returnable: left.lt(0) ? new Decimal(0) : left };
}

/**
 * The line input for returning `quantity` of a bill line: item, description,
 * HSN/SAC, unit, rate, tax rate and account are copied from the bill line, so
 * the return is valued exactly as the goods were billed (tax is recomputed by
 * the purchase document rules).
 *
 * A percentage discount is copied as it is. A fixed-amount discount is shared
 * out by quantity: quantity ÷ billed × the bill line's discount, rounded to
 * paise and never more than what other returns left of it; the return that
 * takes the line's last units gets exactly what is left. So the returns of a
 * line together never discount more than the bill did, and exactly as much
 * when everything comes back. The share never exceeds the part's own amount.
 */
export function returnLineInput(billLine: StoredDocumentLine & { discountAmount: { toString(): string } }, quantity: Decimal, others: ReturnedOnLine): DocumentLineInput {
  const input: DocumentLineInput = { ...storedLineAsInput(billLine), quantity: quantity.toString() };
  if (billLine.discountType !== 'amount' || billLine.discountValue == null) return input;
  const billed = new Decimal(billLine.quantity.toString());
  const lineDiscount = new Decimal(billLine.discountAmount.toString());
  const left = Decimal.max(lineDiscount.minus(others.discountAmount), 0);
  const share = others.quantity.plus(quantity).gte(billed) ? left : Decimal.min(lineDiscount.times(quantity).dividedBy(billed).toDecimalPlaces(2, Decimal.ROUND_HALF_UP), left);
  const partAmount = new Decimal(billLine.rate.toString()).times(quantity).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const value = Decimal.min(share, partAmount);
  return value.isZero() ? { ...input, discountType: null, discountValue: null } : { ...input, discountValue: toAmountString(value) };
}
