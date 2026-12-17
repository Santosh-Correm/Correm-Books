import type { PostingLineInput } from '../../accounting/index.js';
import { purchaseCostLines, purchaseRoundOffLine, type PurchaseCostLine } from '../../shared/purchase-posting.js';

/** The amounts of a bill-like purchase document, as decimal strings. */
export interface PurchaseDocumentAmounts {
  vendorId: string;
  /** e.g. "Bill 4521"; used on the payable line. */
  label: string;
  reverseCharge: boolean;
  lines: readonly PurchaseCostLine[];
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  roundOff: string;
  /** Payable to the vendor (excludes reverse-charge tax). */
  total: string;
}

/**
 * Ledger lines of a bill: the purchase cost lines (expense, input tax, reverse
 * charge), then Cr Accounts Payable (vendor) for the total, then round-off.
 * A vendor credit posts the same lines with sides swapped (see swapSides).
 */
export function purchasePostingLines(doc: PurchaseDocumentAmounts, inputTaxClaimable: boolean): PostingLineInput[] {
  return [
    ...purchaseCostLines(doc, inputTaxClaimable),
    { systemKey: 'accounts_payable', credit: doc.total, vendorId: doc.vendorId, description: doc.label },
    ...purchaseRoundOffLine(doc.roundOff),
  ];
}
