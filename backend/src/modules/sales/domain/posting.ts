import { dec, toAmountString } from '../../../common/money/money.js';
import type { PostingLineInput } from '../../accounting/index.js';
import { totalsByAccount } from '../../shared/document-lines.js';

/** The amounts of an invoice-like sales document, as decimal strings. */
export interface SalesDocumentAmounts {
  customerId: string;
  /** e.g. "Invoice INV-000001"; used on the receivable line. */
  label: string;
  lines: readonly { accountId: string; taxableAmount: string }[];
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  roundOff: string;
  total: string;
}

/**
 * Ledger lines of a sales invoice:
 *   Dr Accounts Receivable (customer)  total
 *   Cr income account(s)               taxable value per account
 *   Cr Output CGST / SGST / IGST       tax per component
 *   Dr/Cr Rounding Off                 round-off, if any
 * A credit note posts the same lines with sides swapped (see swapSides).
 * Zero-amount lines are dropped by the posting service.
 */
export function salesPostingLines(doc: SalesDocumentAmounts): PostingLineInput[] {
  const byAccount = totalsByAccount(doc.lines, (l) => l.taxableAmount);
  const lines: PostingLineInput[] = [
    { systemKey: 'accounts_receivable', debit: doc.total, customerId: doc.customerId, description: doc.label },
    ...[...byAccount].map(([accountId, amount]) => ({ accountId, credit: amount })),
    { systemKey: 'output_cgst', credit: doc.cgstTotal, taxComponent: 'cgst' },
    { systemKey: 'output_sgst', credit: doc.sgstTotal, taxComponent: 'sgst' },
    { systemKey: 'output_igst', credit: doc.igstTotal, taxComponent: 'igst' },
  ];
  const roundOff = dec(doc.roundOff);
  if (roundOff.gt(0)) lines.push({ systemKey: 'round_off', credit: toAmountString(roundOff) });
  if (roundOff.lt(0)) lines.push({ systemKey: 'round_off', debit: toAmountString(roundOff.negated()) });
  return lines;
}
