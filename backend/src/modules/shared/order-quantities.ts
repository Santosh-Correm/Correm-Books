import { Decimal } from '../../common/money/money.js';
import type { TenantDb } from '../../database/prisma-client.js';
import { Prisma } from '../../generated/tenant/client.js';

/**
 * Ordered / committed / billed quantities of an order's lines — one query for
 * both sides (sales order → invoices, purchase order → bills), so the two
 * follow the same rules:
 *
 *   committed    = on documents that are not void (drafts included) — the limit
 *   billed       = on approved documents (not draft, not void)       — closes the order
 *   discountUsed = discount amount on the not-void documents         — what is left of a fixed discount
 */
export interface OrderLineQuantities {
  lineId: string;
  ordered: Decimal;
  committed: Decimal;
  billed: Decimal;
  discountUsed: Decimal;
}

// Table and column names are fixed here (never from input); they are spliced as identifiers.
const SIDES = {
  sales: { orderLines: 'sales_order_lines', orderFk: 'sales_order_id', docLines: 'invoice_lines', docLineLink: 'sales_order_line_id', docs: 'invoices', docFk: 'invoice_id' },
  purchase: { orderLines: 'purchase_order_lines', orderFk: 'purchase_order_id', docLines: 'bill_lines', docLineLink: 'purchase_order_line_id', docs: 'bills', docFk: 'bill_id' },
} as const;

export type OrderSide = keyof typeof SIDES;

export async function orderLineQuantities(db: TenantDb, side: OrderSide, organisationId: number, orderId: string, excludeDocumentId?: string): Promise<OrderLineQuantities[]> {
  const t = SIDES[side];
  const raw = (name: string) => Prisma.raw(`"${name}"`);
  const exclude = excludeDocumentId ? Prisma.sql`AND d.id <> ${excludeDocumentId}::uuid` : Prisma.empty;
  const rows = await db.$queryRaw<{ lineId: string; ordered: string; committed: string; billed: string; discountUsed: string }[]>(Prisma.sql`
    SELECT ol.id AS "lineId", ol.quantity::text AS ordered,
           COALESCE(SUM(dl.quantity) FILTER (WHERE d.status <> 'void'), 0)::text AS committed,
           COALESCE(SUM(dl.quantity) FILTER (WHERE d.status NOT IN ('draft', 'void')), 0)::text AS billed,
           COALESCE(SUM(dl.discount_amount) FILTER (WHERE d.status <> 'void'), 0)::text AS "discountUsed"
      FROM ${raw(t.orderLines)} ol
      LEFT JOIN ${raw(t.docLines)} dl ON dl.${raw(t.docLineLink)} = ol.id
      LEFT JOIN ${raw(t.docs)} d ON d.id = dl.${raw(t.docFk)} ${exclude}
     WHERE ol.organisation_id = ${organisationId} AND ol.${raw(t.orderFk)} = ${orderId}::uuid
     GROUP BY ol.id, ol.quantity, ol.line_number
     ORDER BY ol.line_number`);
  return rows.map((r) => ({
    lineId: r.lineId,
    ordered: new Decimal(r.ordered),
    committed: new Decimal(r.committed),
    billed: new Decimal(r.billed),
    discountUsed: new Decimal(r.discountUsed),
  }));
}

/** Total quantity per order line in one document's lines (several lines may bill the same order line). */
export function quantityPerOrderLine<K extends string>(lines: readonly ({ quantity: string } & { [P in K]?: string | null | undefined })[], key: K): Map<string, Decimal> {
  const out = new Map<string, Decimal>();
  for (const l of lines) {
    const id = l[key];
    if (typeof id === 'string' && id) out.set(id, (out.get(id) ?? new Decimal(0)).plus(l.quantity));
  }
  return out;
}

/** True when every line of the order is fully billed on approved documents. */
export const fullyBilled = (q: readonly OrderLineQuantities[]): boolean => q.length > 0 && q.every((x) => x.billed.gte(x.ordered));
