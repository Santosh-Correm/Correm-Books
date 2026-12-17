import { businessRule } from '../../common/errors/app-error.js';
import type { Decimal } from '../../common/money/money.js';
import { ZERO, dec, toAmountString } from '../../common/money/money.js';

/**
 * Rules shared by every "payment settles documents" flow (payments received
 * against invoices, payments made against bills), so both apply them the same
 * way.
 */
export interface PlannedAllocation {
  documentId: string;
  amount: Decimal;
}

/**
 * Validates a set of allocations against a payment's unused amount and
 * returns them ordered by document id: documents are then locked in that
 * order, so two concurrent allocations can never deadlock.
 */
export function planAllocations(
  allocations: readonly { documentId: string; amount: string }[],
  payment: { amount: string; amountApplied: string },
): { ordered: PlannedAllocation[]; total: Decimal } {
  const ids = allocations.map((a) => a.documentId);
  if (new Set(ids).size !== ids.length) throw businessRule('duplicate_allocation', 'Each document may appear only once in an allocation.');
  const ordered = allocations.map((a) => ({ documentId: a.documentId, amount: dec(a.amount) })).sort((x, y) => x.documentId.localeCompare(y.documentId));
  for (const a of ordered) {
    if (a.amount.lte(0) || !a.amount.equals(a.amount.toDecimalPlaces(2))) throw businessRule('allocation_amount', 'Allocation amounts must be greater than zero with at most 2 decimals.');
  }
  const total = ordered.reduce((s, a) => s.plus(a.amount), ZERO);
  const unused = dec(payment.amount).minus(dec(payment.amountApplied));
  if (total.gt(unused)) throw businessRule('over_allocation', `Only ${toAmountString(unused)} of this payment is unallocated.`, { unused: toAmountString(unused) });
  return { ordered, total };
}

/** New paid amount and balance of a document after applying `delta` (negative to release). */
export function settle(doc: { number: string; total: string; amountPaid: string; balanceDue: string }, delta: Decimal): { paid: Decimal; balance: Decimal } {
  const paid = dec(doc.amountPaid).plus(delta);
  const balance = dec(doc.total).minus(paid);
  if (balance.isNegative()) throw businessRule('over_allocation', `Only ${doc.balanceDue} is due on ${doc.number}.`, { balanceDue: doc.balanceDue });
  if (paid.isNegative()) throw new Error(`payment released from ${doc.number} exceeds what was applied`);
  return { paid, balance };
}
