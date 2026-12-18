import { businessRule, notFound } from '../../../common/errors/app-error.js';
import type { ServiceContext } from '../../../common/http/context.js';
import { Decimal, ZERO, toAmountString } from '../../../common/money/money.js';
import { addDays, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import type { Item, Prisma, Warehouse } from '../../../generated/tenant/client.js';
import { accountService, ledgerService } from '../../accounting/index.js';
import { D, qty, shareValue } from './stock.service.js';

const TRANSFERS = ['transfer_out', 'transfer_in'] as const;

/**
 * Module 7 — inventory reports, computed from the stock movement ledger:
 *  - inventory summary: quantity on hand per warehouse, in transit, reorder level (no money);
 *  - valuation summary as of a date: quantity, FIFO value and average cost, with the
 *    Inventory Asset ledger balance beside it (they must agree; a difference is flagged);
 *  - stock movement summary for a period: opening, in, out and closing quantity and value.
 */
export class StockReportService {
  async inventorySummary(ctx: ServiceContext, q: { warehouseId?: string | undefined; search?: string | undefined; lowStock?: boolean; includeInactive?: boolean }) {
    const warehouses = await this.warehouses(ctx, q.warehouseId);
    const items = await this.trackedItems(ctx, { search: q.search, includeInactive: q.includeInactive === true });
    const ids = items.map((i) => i.id);
    const perWarehouse = ids.length === 0 ? [] : await ctx.db.stockMovement.groupBy({ by: ['itemId', 'warehouseId'], where: { organisationId: ctx.organisationId, itemId: { in: ids } }, _sum: { quantity: true } });
    const nonTransfer = ids.length === 0 ? [] : await ctx.db.stockMovement.groupBy({ by: ['itemId'], where: { organisationId: ctx.organisationId, itemId: { in: ids }, sourceType: { notIn: [...TRANSFERS] } }, _sum: { quantity: true } });
    const totalOf = new Map(nonTransfer.map((r) => [r.itemId, D(r._sum.quantity)]));
    const rows = items.map((item) => {
      const mine = perWarehouse.filter((r) => r.itemId === item.id);
      const onHand = mine.reduce((s, r) => s.plus(D(r._sum.quantity)), ZERO);
      const reorderLevel = item.reorderLevel === null ? null : D(item.reorderLevel);
      return {
        itemId: item.id,
        name: item.name,
        sku: item.sku,
        unit: item.unit,
        status: item.status,
        reorderLevel: reorderLevel === null ? null : qty(reorderLevel),
        byWarehouse: warehouses.map((w) => ({ warehouseId: w.id, quantity: qty(D(mine.find((r) => r.warehouseId === w.id)?._sum.quantity)) })),
        stockOnHand: qty(onHand),
        inTransit: qty((totalOf.get(item.id) ?? ZERO).minus(onHand)),
        lowStock: reorderLevel !== null && onHand.lte(reorderLevel),
      };
    });
    const visible = q.lowStock ? rows.filter((r) => r.lowStock) : rows;
    return {
      warehouses: warehouses.map((w) => ({ id: w.id, name: w.name, isPrimary: w.isPrimary, status: w.status })),
      rows: visible,
      totals: { items: visible.length, lowStock: rows.filter((r) => r.lowStock).length },
    };
  }

  async valuation(ctx: ServiceContext, q: { asOf?: string | undefined; warehouseId?: string | undefined }) {
    const asOf = q.asOf ?? todayIst();
    const warehouse = q.warehouseId ? (await this.warehouses(ctx, q.warehouseId))[0] : undefined;
    const items = await this.trackedItems(ctx, { includeInactive: true });
    const ids = items.map((i) => i.id);
    const upTo: Prisma.StockMovementWhereInput = { organisationId: ctx.organisationId, itemId: { in: ids }, movementDate: { lte: toDbDate(asOf) } };
    const totals = ids.length === 0 ? [] : await ctx.db.stockMovement.groupBy({ by: ['itemId'], where: { ...upTo, sourceType: { notIn: [...TRANSFERS] } }, _sum: { quantity: true, value: true } });
    const inWarehouse = warehouse ? await ctx.db.stockMovement.groupBy({ by: ['itemId'], where: { ...upTo, warehouseId: warehouse.id }, _sum: { quantity: true } }) : [];
    let grand = ZERO;
    const rows = items
      .map((item) => {
        const t = totals.find((r) => r.itemId === item.id);
        const totalQty = D(t?._sum.quantity);
        const totalValue = D(t?._sum.value);
        let quantity = totalQty;
        let value = totalValue;
        if (warehouse) {
          quantity = D(inWarehouse.find((r) => r.itemId === item.id)?._sum.quantity);
          value = shareValue(totalValue, [quantity, totalQty.minus(quantity)])[0] ?? ZERO;
        }
        grand = grand.plus(value);
        return {
          itemId: item.id,
          name: item.name,
          sku: item.sku,
          unit: item.unit,
          quantity: qty(quantity),
          value: toAmountString(value),
          averageCost: quantity.gt(0) ? toAmountString(value.dividedBy(quantity), 4) : null,
        };
      })
      .filter((r) => r.quantity !== '0' || r.value !== '0.00');
    let ledger: { accounts: { id: string; name: string; balance: string }[]; balance: string; difference: string; matches: boolean } | null = null;
    if (!warehouse) {
      const system = await accountService.bySystemKey(ctx.db, ctx.organisationId, 'inventory_asset');
      const accountIds = new Set([system.id, ...items.map((i) => i.inventoryAccountId).filter((x): x is string => x !== null)]);
      const balances = (await ledgerService.accountBalances(ctx.db, ctx.organisationId, { to: asOf })).filter((b) => accountIds.has(b.accountId));
      const balance = balances.reduce((s, b) => s.plus(new Decimal(b.debit)).minus(new Decimal(b.credit)), ZERO);
      const accounts = [...accountIds].map((id) => {
        const b = balances.find((x) => x.accountId === id);
        return { id, name: b?.name ?? (id === system.id ? system.name : ''), balance: b ? toAmountString(new Decimal(b.debit).minus(new Decimal(b.credit))) : '0.00' };
      });
      const difference = balance.minus(grand);
      ledger = { accounts, balance: toAmountString(balance), difference: toAmountString(difference), matches: difference.isZero() };
    }
    return { asOf, warehouseId: warehouse?.id ?? null, rows, totalValue: toAmountString(grand), ledger };
  }

  async movementSummary(ctx: ServiceContext, q: { from: string; to: string; warehouseId?: string | undefined }) {
    if (q.to < q.from) throw businessRule('invalid_period', 'The end of the period is before its start.');
    const warehouse = q.warehouseId ? (await this.warehouses(ctx, q.warehouseId))[0] : undefined;
    const items = await this.trackedItems(ctx, { includeInactive: true });
    const ids = items.map((i) => i.id);
    const scope: Prisma.StockMovementWhereInput = warehouse
      ? { organisationId: ctx.organisationId, itemId: { in: ids }, warehouseId: warehouse.id }
      : { organisationId: ctx.organisationId, itemId: { in: ids }, sourceType: { notIn: [...TRANSFERS] } };
    const opening = ids.length === 0 ? [] : await ctx.db.stockMovement.groupBy({ by: ['itemId'], where: { ...scope, movementDate: { lt: toDbDate(q.from) } }, _sum: { quantity: true, value: true } });
    const period = ids.length === 0 ? [] : await ctx.db.stockMovement.findMany({ where: { ...scope, movementDate: { gte: toDbDate(q.from), lte: toDbDate(q.to) } }, select: { itemId: true, quantity: true, value: true } });
    const sums = { opening: ZERO, in: ZERO, out: ZERO, closing: ZERO };
    const rows = items
      .map((item) => {
        const o = opening.find((r) => r.itemId === item.id);
        const a = { openingQty: D(o?._sum.quantity), openingValue: D(o?._sum.value), inQty: ZERO, inValue: ZERO, outQty: ZERO, outValue: ZERO };
        for (const m of period) {
          if (m.itemId !== item.id) continue;
          const quantity = D(m.quantity);
          const value = D(m.value);
          if (quantity.gt(0) || (quantity.isZero() && value.gt(0))) {
            a.inQty = a.inQty.plus(quantity);
            a.inValue = a.inValue.plus(value);
          } else {
            a.outQty = a.outQty.minus(quantity);
            a.outValue = a.outValue.minus(value);
          }
        }
        const closingQty = a.openingQty.plus(a.inQty).minus(a.outQty);
        const closingValue = a.openingValue.plus(a.inValue).minus(a.outValue);
        sums.opening = sums.opening.plus(a.openingValue);
        sums.in = sums.in.plus(a.inValue);
        sums.out = sums.out.plus(a.outValue);
        sums.closing = sums.closing.plus(closingValue);
        const money = (d: Decimal) => (warehouse ? null : toAmountString(d));
        return {
          itemId: item.id,
          name: item.name,
          sku: item.sku,
          unit: item.unit,
          openingQuantity: qty(a.openingQty),
          openingValue: money(a.openingValue),
          inQuantity: qty(a.inQty),
          inValue: money(a.inValue),
          outQuantity: qty(a.outQty),
          outValue: money(a.outValue),
          closingQuantity: qty(closingQty),
          closingValue: money(closingValue),
        };
      })
      .filter((r) => [r.openingQuantity, r.inQuantity, r.outQuantity, r.closingQuantity].some((v) => v !== '0') || (r.openingValue ?? '0.00') !== '0.00' || (r.closingValue ?? '0.00') !== '0.00');
    return {
      from: q.from,
      to: q.to,
      openingDate: addDays(q.from, -1),
      warehouseId: warehouse?.id ?? null,
      rows,
      totals: warehouse ? null : { openingValue: toAmountString(sums.opening), inValue: toAmountString(sums.in), outValue: toAmountString(sums.out), closingValue: toAmountString(sums.closing) },
    };
  }

  private async warehouses(ctx: ServiceContext, warehouseId?: string): Promise<Warehouse[]> {
    if (warehouseId) {
      const w = await ctx.db.warehouse.findFirst({ where: { id: warehouseId, organisationId: ctx.organisationId } });
      if (!w) throw notFound('Warehouse');
      return [w];
    }
    return ctx.db.warehouse.findMany({ where: { organisationId: ctx.organisationId }, orderBy: [{ isPrimary: 'desc' }, { status: 'asc' }, { nameKey: 'asc' }] });
  }

  private trackedItems(ctx: ServiceContext, f: { search?: string | undefined; includeInactive: boolean }): Promise<Item[]> {
    return ctx.db.item.findMany({
      where: {
        organisationId: ctx.organisationId,
        trackInventory: true,
        ...(f.includeInactive ? {} : { status: 'active' }),
        ...(f.search ? { OR: [{ name: { contains: f.search, mode: 'insensitive' } }, { sku: { startsWith: f.search, mode: 'insensitive' } }] } : {}),
      },
      orderBy: [{ nameKey: 'asc' }],
    });
  }
}

export const stockReportService = new StockReportService();
