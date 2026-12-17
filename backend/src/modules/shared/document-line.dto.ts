import { money, plain, plainOrNull, type DecimalLike } from '../../common/utils/db-values.js';
import { z } from '../../openapi/zod.js';
import type { OrderLineQuantities } from './order-quantities.js';

/** The response shape of a stored document line (estimate, order; invoices and bills keep their own). */
export const DocumentLineDto = z.object({
  id: z.string(), lineNumber: z.number(), itemId: z.string().nullable(), description: z.string(), hsnSac: z.string().nullable(), quantity: z.string(), unit: z.string().nullable(),
  rate: z.string(), discountType: z.string().nullable(), discountValue: z.string().nullable(), taxRateId: z.string().nullable(), taxRatePercent: z.string().nullable(),
  accountId: z.string(), grossAmount: z.string(), discountAmount: z.string(), taxableAmount: z.string(), cgstAmount: z.string(), sgstAmount: z.string(),
  igstAmount: z.string(), totalAmount: z.string(),
});

/** An order line with how much of it is on documents (drafts included) and on approved documents. */
export const OrderLineDto = DocumentLineDto.extend({
  quantityOnDocuments: z.string().openapi({ description: 'On invoices / bills that are not void (drafts included)' }),
  quantityBilled: z.string().openapi({ description: 'On approved invoices / bills' }),
  quantityRemaining: z.string().openapi({ description: 'Ordered minus on documents: what a new invoice / bill can still take' }),
});

type Decimalish = DecimalLike;
export interface StoredLineRow {
  id: string; lineNumber: number; itemId: string | null; description: string; hsnSac: string | null; quantity: Decimalish; unit: string | null; rate: Decimalish;
  discountType: string | null; discountValue: Decimalish | null; taxRateId: string | null; taxRatePercent: Decimalish | null; accountId: string;
  grossAmount: Decimalish; discountAmount: Decimalish; taxableAmount: Decimalish; cgstAmount: Decimalish; sgstAmount: Decimalish; igstAmount: Decimalish; totalAmount: Decimalish;
}

export function toDocumentLineDto(l: StoredLineRow): z.output<typeof DocumentLineDto> {
  return {
    id: l.id, lineNumber: l.lineNumber, itemId: l.itemId, description: l.description, hsnSac: l.hsnSac, quantity: plain(l.quantity), unit: l.unit, rate: plain(l.rate),
    discountType: l.discountType, discountValue: plainOrNull(l.discountValue), taxRateId: l.taxRateId, taxRatePercent: plainOrNull(l.taxRatePercent),
    accountId: l.accountId, grossAmount: money(l.grossAmount), discountAmount: money(l.discountAmount), taxableAmount: money(l.taxableAmount),
    cgstAmount: money(l.cgstAmount), sgstAmount: money(l.sgstAmount), igstAmount: money(l.igstAmount), totalAmount: money(l.totalAmount),
  };
}

export function toOrderLineDto(l: StoredLineRow, q: OrderLineQuantities | undefined): z.output<typeof OrderLineDto> {
  const committed = q?.committed.toString() ?? '0';
  return {
    ...toDocumentLineDto(l),
    quantityOnDocuments: committed,
    quantityBilled: q?.billed.toString() ?? '0',
    quantityRemaining: q ? q.ordered.minus(q.committed).toString() : l.quantity.toString(),
  };
}

/** How far an order is billed on approved documents: none, part, or every line in full. */
export function billingProgress<W extends string>(q: readonly OrderLineQuantities[], word: W): `not_${W}` | `partially_${W}` | W {
  if (q.length > 0 && q.every((x) => x.billed.gte(x.ordered))) return word;
  return q.every((x) => x.billed.isZero()) ? `not_${word}` : `partially_${word}`;
}
