import { dec, toAmountString } from '../../common/money/money.js';
import type { PostingLineInput } from '../accounting/index.js';
import { totalsByAccount } from './document-lines.js';

/** Amounts of a purchase-side document line (bill, vendor credit, expense). */
export interface PurchaseCostLine {
  accountId: string;
  taxableAmount: string;
  /** CGST + SGST + IGST of the line. */
  taxAmount: string;
}

/**
 * The debit side of any purchase (bill, vendor credit, expense):
 *   Dr expense/asset account(s)       taxable value (plus the tax when it cannot be claimed)
 *   Dr Input CGST / SGST / IGST       tax, when the organisation can claim input tax credit
 *   Cr GST Payable (reverse charge)   tax, for reverse-charge documents
 * The caller adds what was owed or paid (payable, bank, cash, reimbursement) and round-off.
 */
export function purchaseCostLines(
  doc: { lines: readonly PurchaseCostLine[]; cgstTotal: string; sgstTotal: string; igstTotal: string; reverseCharge: boolean },
  inputTaxClaimable: boolean,
): PostingLineInput[] {
  const costLines = doc.lines.map((l) => ({ accountId: l.accountId, cost: inputTaxClaimable ? l.taxableAmount : toAmountString(dec(l.taxableAmount).plus(dec(l.taxAmount))) }));
  const lines: PostingLineInput[] = [...totalsByAccount(costLines, (l) => l.cost)].map(([accountId, amount]) => ({ accountId, debit: amount }));
  if (inputTaxClaimable) {
    lines.push(
      { systemKey: 'input_cgst', debit: doc.cgstTotal, taxComponent: 'cgst' },
      { systemKey: 'input_sgst', debit: doc.sgstTotal, taxComponent: 'sgst' },
      { systemKey: 'input_igst', debit: doc.igstTotal, taxComponent: 'igst' },
    );
  }
  if (doc.reverseCharge) {
    lines.push(
      { systemKey: 'reverse_charge_payable', credit: doc.cgstTotal, taxComponent: 'cgst' },
      { systemKey: 'reverse_charge_payable', credit: doc.sgstTotal, taxComponent: 'sgst' },
      { systemKey: 'reverse_charge_payable', credit: doc.igstTotal, taxComponent: 'igst' },
    );
  }
  return lines;
}

/** Round-off line of a purchase document (positive round-off adds to the cost). */
export function purchaseRoundOffLine(roundOff: string): PostingLineInput[] {
  const r = dec(roundOff);
  if (r.gt(0)) return [{ systemKey: 'round_off', debit: toAmountString(r) }];
  if (r.lt(0)) return [{ systemKey: 'round_off', credit: toAmountString(r.negated()) }];
  return [];
}
