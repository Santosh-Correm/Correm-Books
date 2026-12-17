import { Decimal, toAmountString } from '../../common/money/money.js';
import type { DiscountType } from '../../generated/tenant/client.js';
import type { DocumentLineInput } from './document-lines.js';

/** The stored columns every document line shares (invoice, bill, estimate, order, credit). */
export interface StoredDocumentLine {
  itemId: string | null;
  description: string;
  hsnSac: string | null;
  quantity: { toString(): string };
  unit: string | null;
  rate: { toString(): string };
  discountType: DiscountType | null;
  discountValue: { toString(): string } | null;
  taxRateId: string | null;
  accountId: string;
}

/**
 * A stored line as line input again (to edit a document, or to copy it into
 * another: estimate → invoice, estimate → order). Rates and discounts are
 * copied exactly; tax is recomputed by the receiving document.
 */
export function storedLineAsInput(l: StoredDocumentLine): DocumentLineInput {
  return {
    itemId: l.itemId,
    description: l.description,
    hsnSac: l.hsnSac,
    quantity: l.quantity.toString(),
    unit: l.unit,
    rate: l.rate.toString(),
    discountType: l.discountType,
    discountValue: l.discountValue?.toString() ?? null,
    taxRateId: l.taxRateId,
    accountId: l.accountId,
  };
}

/**
 * The part of an order line not yet on any document, as line input
 * (sales order → invoice, purchase order → bill). A percentage discount is
 * copied as it is. A fixed-amount discount becomes what is left of the order
 * line's discount after the not-void documents already made from it — never
 * below zero and never above this part's amount — so the documents together
 * never discount more than the order did, and discount exactly as much when
 * they bill the whole line.
 */
export function remainingOrderLineInput(l: StoredDocumentLine, quantity: Decimal, discountUsed: Decimal): DocumentLineInput {
  const input = { ...storedLineAsInput(l), quantity: quantity.toString() };
  if (l.discountType !== 'amount' || l.discountValue == null) return input;
  const partAmount = new Decimal(l.rate.toString()).times(quantity).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const left = Decimal.min(Decimal.max(new Decimal(l.discountValue.toString()).minus(discountUsed), 0), partAmount);
  return left.isZero() ? { ...input, discountType: null, discountValue: null } : { ...input, discountValue: toAmountString(left) };
}
