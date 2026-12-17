import { dec, toAmountString } from '../../../common/money/money.js';
import { money, type DecimalLike } from '../../../common/utils/db-values.js';
import type { PurchaseDocumentAmounts } from './posting.js';

/** A stored bill or vendor credit, as the amounts its posting needs. */
export interface StoredPurchaseDocument {
  vendorId: string;
  reverseCharge: boolean;
  lines: readonly { accountId: string; taxableAmount: DecimalLike; cgstAmount: DecimalLike; sgstAmount: DecimalLike; igstAmount: DecimalLike }[];
  cgstTotal: DecimalLike;
  sgstTotal: DecimalLike;
  igstTotal: DecimalLike;
  roundOff: DecimalLike;
  total: DecimalLike;
}

export function purchaseAmountsOf(doc: StoredPurchaseDocument, label: string): PurchaseDocumentAmounts {
  return {
    vendorId: doc.vendorId,
    label,
    reverseCharge: doc.reverseCharge,
    lines: doc.lines.map((l) => ({
      accountId: l.accountId,
      taxableAmount: money(l.taxableAmount),
      taxAmount: toAmountString(dec(money(l.cgstAmount)).plus(dec(money(l.sgstAmount))).plus(dec(money(l.igstAmount)))),
    })),
    cgstTotal: money(doc.cgstTotal),
    sgstTotal: money(doc.sgstTotal),
    igstTotal: money(doc.igstTotal),
    roundOff: money(doc.roundOff),
    total: money(doc.total),
  };
}
