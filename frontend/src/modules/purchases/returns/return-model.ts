import type { components } from '@/api/schema';
import { dec } from '@/utils/money';

/**
 * Purchase returns: goods sent back to the vendor against an approved bill,
 * line by line. Pure helpers for the form (quantities stay strings, never
 * floats) and the wording shared by list, detail and the bill's panel.
 */

export type PurchaseReturn = components['schemas']['PurchaseReturn'];
export type PurchaseReturnSummary = components['schemas']['PurchaseReturnSummary'];
export type Returnable = components['schemas']['ReturnableQuantities'];
export type ReturnableLine = Returnable['lines'][number];

/** Statuses as the backend reports them; "credited" is derived (a vendor credit that is not void was made from it). */
export const RETURN_STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'returned', label: 'Returned' },
  { value: 'credited', label: 'Credited' },
  { value: 'void', label: 'Void' },
];

/** Bills whose goods can be returned: approved and not void. */
export const RETURNABLE_BILL_STATUSES = ['open', 'partially_paid', 'paid'];

const QUANTITY = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/;

/** Return quantity typed per bill line (keyed by bill line id); empty means "not returned". */
export type Quantities = Record<string, string>;

/** Why a typed quantity cannot be sent, per bill line; empty when all are fine. */
export function quantityProblems(lines: readonly ReturnableLine[], quantities: Quantities): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of lines) {
    const raw = (quantities[l.billLineId] ?? '').trim();
    if (raw === '') continue;
    if (!QUANTITY.test(raw)) out[l.billLineId] = 'Enter a quantity, for example 2 or 1.5';
    else if (dec(raw).gt(l.returnable)) out[l.billLineId] = dec(l.returnable).isZero() ? 'Nothing left to return on this line' : `At most ${trimQuantity(l.returnable)}`;
  }
  return out;
}

/** The lines to send: only quantities above zero, in the bill's line order. */
export function returnLinesBody(lines: readonly ReturnableLine[], quantities: Quantities): { billLineId: string; quantity: string }[] {
  return [...lines]
    .sort((a, b) => a.lineNumber - b.lineNumber)
    .map((l) => ({ billLineId: l.billLineId, quantity: (quantities[l.billLineId] ?? '').trim() }))
    .filter((l) => QUANTITY.test(l.quantity) && dec(l.quantity).gt(0));
}

/** A saved return's quantities, for its edit form. */
export function quantitiesOf(r: Pick<PurchaseReturn, 'lines'>): Quantities {
  return Object.fromEntries(r.lines.map((l) => [l.billLineId, trimQuantity(l.quantity)]));
}

/** "2.000000" → "2", "1.500" → "1.5" (quantities come back with trailing zeros). */
export function trimQuantity(q: string): string {
  return q.includes('.') ? q.replace(/\.?0+$/, '') : q;
}

/** The stored status that drives the actions ("credited" is a returned return with a live vendor credit). */
export function storedStatus(r: Pick<PurchaseReturn, 'status'>): 'draft' | 'returned' | 'void' {
  return r.status === 'credited' ? 'returned' : r.status;
}
