import { Decimal, roundTo, toAmountString } from '../../common/money/money.js';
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
 * another: estimate → invoice, order → invoice/bill). Rates and percentage
 * discounts are copied exactly; tax is recomputed by the receiving document.
 * When only part of the quantity is copied, a fixed-amount discount is
 * prorated to that part (rounded to the paisa), so billing an order in parts
 * never discounts more than the order did.
 */
export function storedLineAsInput(l: StoredDocumentLine, quantity?: string): DocumentLineInput {
  const full = l.quantity.toString();
  let discountValue = l.discountValue?.toString() ?? null;
  if (quantity !== undefined && discountValue !== null && l.discountType === 'amount' && !new Decimal(quantity).eq(full)) {
    discountValue = toAmountString(roundTo(new Decimal(discountValue).times(quantity).div(full)));
  }
  return {
    itemId: l.itemId,
    description: l.description,
    hsnSac: l.hsnSac,
    quantity: quantity ?? l.quantity.toString(),
    unit: l.unit,
    rate: l.rate.toString(),
    discountType: l.discountType,
    discountValue,
    taxRateId: l.taxRateId,
    accountId: l.accountId,
  };
}
