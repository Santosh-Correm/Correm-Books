import { money, type DecimalLike } from '../../../common/utils/db-values.js';
import type { SalesDocumentAmounts } from './posting.js';

/** A stored invoice or credit note, as the amounts its posting needs. */
export interface StoredSalesDocument {
  customerId: string;
  lines: readonly { accountId: string; taxableAmount: DecimalLike }[];
  cgstTotal: DecimalLike;
  sgstTotal: DecimalLike;
  igstTotal: DecimalLike;
  roundOff: DecimalLike;
  total: DecimalLike;
}

export function salesAmountsOf(doc: StoredSalesDocument, label: string): SalesDocumentAmounts {
  return {
    customerId: doc.customerId,
    label,
    lines: doc.lines.map((l) => ({ accountId: l.accountId, taxableAmount: money(l.taxableAmount) })),
    cgstTotal: money(doc.cgstTotal),
    sgstTotal: money(doc.sgstTotal),
    igstTotal: money(doc.igstTotal),
    roundOff: money(doc.roundOff),
    total: money(doc.total),
  };
}
