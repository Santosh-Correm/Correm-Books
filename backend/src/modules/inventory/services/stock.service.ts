import { randomUUID } from 'node:crypto';
import { businessRule, notFound } from '../../../common/errors/app-error.js';
import type { ServiceContext, TxContext } from '../../../common/http/context.js';
import { Decimal, ZERO, allocate, dec, roundTo, toAmountString } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, plain, toDbDate, type DecimalLike } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Item, Prisma, StockMovementSource, Warehouse } from '../../../generated/tenant/client.js';
import { accountService, postingService, type PostingLineInput } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { firstShortfall, replayFifo, StockReplayError, type MovementKind, type ReplayMovement, type WarehouseShortfall } from '../domain/fifo.js';
import { StockEvents } from '../events/stock.events.js';
import { StockRepository, type MovementRow } from '../repositories/stock.repository.js';
import type { OpeningStockInput } from '../validators/stock.schema.js';
import { warehouseService } from './warehouse.service.js';

/** Sales and purchase documents that move stock when approved. */
export type StockDocumentType = 'invoice' | 'bill' | 'credit_note' | 'vendor_credit';

/** What the stock ledger needs from an approved document (the caller passes its own stored record). */
export interface StockDocument {
  id: string;
  number: string;
  /** The document date (DATE column). */
  date: Date;
  warehouseId: string | null;
  lines: readonly {
    id: string;
    itemId: string | null;
    quantity: DecimalLike;
    accountId: string;
    taxableAmount: DecimalLike;
    cgstAmount: DecimalLike;
    sgstAmount: DecimalLike;
    igstAmount: DecimalLike;
  }[];
}

/** A source of movements: a document, an adjustment, a transfer order, or an item (opening stock). */
export interface StockSourceRef {
  type: StockMovementSource;
  id: string;
}

type JournalSource = Exclude<StockMovementSource, 'transfer_out' | 'transfer_in'>;

/** Journal source type of each source's stock posting (sourceModule "inventory"). */
export const STOCK_JOURNAL_SOURCE: Record<JournalSource, string> = {
  opening: 'stock_opening',
  bill: 'stock_bill',
  invoice: 'stock_invoice',
  credit_note: 'stock_credit_note',
  vendor_credit: 'stock_vendor_credit',
  adjustment: 'inventory_adjustment',
};

const LABEL: Record<StockMovementSource, string> = {
  opening: 'opening stock',
  bill: 'bill',
  invoice: 'invoice',
  credit_note: 'credit note',
  vendor_credit: 'vendor credit',
  adjustment: 'inventory adjustment',
  transfer_out: 'transfer order',
  transfer_in: 'transfer order',
};

const DIRECTION: Record<StockDocumentType, 1 | -1> = { invoice: -1, bill: 1, credit_note: 1, vendor_credit: -1 };

/** Prisma Decimal (or any decimal-like) → common money Decimal, through its exact string. */
export const D = (v: DecimalLike | null | undefined): Decimal => (v === null || v === undefined ? ZERO : new Decimal(v.toString()));
const isTransfer = (t: StockMovementSource): t is 'transfer_out' | 'transfer_in' => t === 'transfer_out' || t === 'transfer_in';
const refKey = (r: StockSourceRef) => `${isTransfer(r.type) ? 'transfer' : r.type}:${r.id}`;

interface JournalPlan {
  sourceType: string;
  /** Net amount per account the journal should have (debit positive). */
  desired: Map<string, Decimal>;
  active: Awaited<ReturnType<typeof postingService.activePostingFor>>;
  date: string | null;
  number: string | null;
  itemName: string | null;
}

/** Changes of an item's movements are made through applyChange (see StockService). */
export interface StockChange {
  itemIds: readonly string[];
  /** The record being changed; its own stock journal is (re)posted on its own date. */
  primary: StockSourceRef;
  /** Inserts and deletes the movements; runs after the item rows are locked. */
  mutate: () => Promise<void>;
}

/**
 * Module 7 — the stock ledger and its valuation.
 *
 * Documents keep posting exactly as before; stock adds a separate system
 * journal per source (sourceModule "inventory", see STOCK_JOURNAL_SOURCE):
 *   bill           Dr item inventory account  / Cr the bill line's account   (cost as the bill debited it)
 *   invoice        Dr item purchase (COGS) acc / Cr item inventory account    (FIFO value)
 *   credit note    Dr item inventory account  / Cr item purchase (COGS) acc  (cost the goods left at)
 *   vendor credit  Dr the line's account      / Cr item inventory account    (FIFO value)
 *   opening stock  Dr item inventory account  / Cr Opening Balance Offset
 *   adjustment     Dr/Cr item inventory account vs the adjustment's account
 * Transfers move quantity between warehouses and post nothing.
 *
 * Every change: lock the affected items (in id order) → change the movements
 * → refuse if any warehouse would go below zero on any date → replay FIFO per
 * item → store changed values → for every source whose value changed,
 * reverse its stock journal and post the new one on the source's date
 * (refused with stock_revaluation_locked when that date is locked). So the
 * Inventory Asset balance always equals the sum of the movement values.
 */
export class StockService {
  constructor(private readonly repo = new StockRepository()) {}

  // ---- sales and purchase documents --------------------------------------------

  /** Validates the warehouse chosen on a document draft (null: the primary warehouse at approval). */
  async documentWarehouse(ctx: Pick<TxContext, 'db' | 'organisationId'>, warehouseId: string | null | undefined): Promise<string | null> {
    if (!warehouseId) return null;
    return (await warehouseService.requireActive(ctx, warehouseId)).id;
  }

  /**
   * Called by the document's approve(), in its transaction, after its own
   * posting: records the movements of the lines with tracked items and posts
   * their stock journal. A document without tracked items is left untouched.
   */
  async documentApproved(ctx: TxContext, type: StockDocumentType, doc: StockDocument): Promise<void> {
    const itemIds = [...new Set(doc.lines.map((l) => l.itemId).filter((x): x is string => x !== null))];
    if (itemIds.length === 0) return;
    const tracked = new Map((await ctx.db.item.findMany({ where: { organisationId: ctx.organisationId, id: { in: itemIds }, trackInventory: true } })).map((i) => [i.id, i]));
    const lines = doc.lines.filter((l) => l.itemId !== null && tracked.has(l.itemId) && !D(l.quantity).isZero());
    if (lines.length === 0) return;

    const warehouse = doc.warehouseId ? await warehouseService.requireActive(ctx, doc.warehouseId) : await warehouseService.ensurePrimary(ctx);
    if (!doc.warehouseId) await this.assignWarehouse(ctx, type, doc.id, warehouse.id);
    let taxIsCost = false;
    if (type === 'bill') {
      const s = await settingsService.get(ctx.db, ctx.organisationId);
      taxIsCost = !(s.gstRegistered && !s.compositionScheme); // the bill debited the tax to the line's account
    }
    const rows: Prisma.StockMovementCreateManyInput[] = lines.map((l) => {
      const quantity = D(l.quantity);
      const base = {
        organisationId: ctx.organisationId,
        itemId: l.itemId as string,
        warehouseId: warehouse.id,
        movementDate: doc.date,
        sourceType: type,
        sourceId: doc.id,
        sourceLineId: l.id,
        sourceNumber: doc.number,
      };
      if (type === 'bill') {
        const tax = D(l.cgstAmount).plus(D(l.sgstAmount)).plus(D(l.igstAmount));
        const value = roundTo(taxIsCost ? D(l.taxableAmount).plus(tax) : D(l.taxableAmount), 2);
        return { ...base, quantity: toAmountString(quantity, 6), unitCost: toAmountString(value.dividedBy(quantity), 6), value: toAmountString(value) };
      }
      return { ...base, quantity: toAmountString(DIRECTION[type] < 0 ? quantity.negated() : quantity, 6), unitCost: null, value: '0' };
    });
    await this.applyChange(ctx, { itemIds: [...tracked.keys()], primary: { type, id: doc.id }, mutate: () => this.repo.insert(ctx.db, rows) });
  }

  /** Called by the document's void(), in its transaction: removes its movements and reverses its stock journal. */
  async documentVoided(ctx: TxContext, type: StockDocumentType, docId: string): Promise<void> {
    const rows = await this.repo.ofSource(ctx.db, ctx.organisationId, type, docId);
    const active = await postingService.activePostingFor(ctx, STOCK_JOURNAL_SOURCE[type], docId);
    if (rows.length === 0 && !active) return;
    await this.applyChange(ctx, {
      itemIds: rows.map((r) => r.itemId),
      primary: { type, id: docId },
      mutate: async () => {
        await this.repo.deleteOfSource(ctx.db, ctx.organisationId, [type], docId);
      },
    });
  }

  // ---- opening stock -------------------------------------------------------------

  /** Sets (or replaces, or with no lines removes) an item's opening stock and posts it. */
  async setOpeningStock(ctx: ServiceContext, itemId: string, input: OpeningStockInput) {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const item = await this.trackedItem(txc, itemId);
      await warehouseService.ensurePrimary(txc);
      const seen = new Set<string>();
      for (const l of input.lines) {
        if (seen.has(l.warehouseId)) throw businessRule('opening_stock_duplicate_warehouse', 'Give each warehouse once.', { warehouseId: l.warehouseId });
        seen.add(l.warehouseId);
        await warehouseService.requireActive(txc, l.warehouseId);
      }
      const lines = input.lines.filter((l) => !dec(l.quantity).isZero());
      const rows: Prisma.StockMovementCreateManyInput[] = lines.map((l) => ({
        organisationId: ctx.organisationId,
        itemId,
        warehouseId: l.warehouseId,
        movementDate: toDbDate(input.asOfDate),
        sourceType: 'opening',
        sourceId: itemId,
        sourceLineId: null,
        sourceNumber: null,
        quantity: l.quantity,
        unitCost: l.unitCost,
        value: toAmountString(dec(l.quantity).times(dec(l.unitCost))),
      }));
      await this.applyChange(txc, {
        itemIds: [itemId],
        primary: { type: 'opening', id: itemId },
        mutate: async () => {
          await this.repo.deleteOfSource(tx, ctx.organisationId, ['opening'], itemId);
          await this.repo.insert(tx, rows);
        },
      });
      const quantity = lines.reduce((s, l) => s.plus(dec(l.quantity)), ZERO);
      const value = lines.reduce((s, l) => s.plus(dec(toAmountString(dec(l.quantity).times(dec(l.unitCost))))), ZERO);
      const facts = { itemId, asOfDate: rows.length > 0 ? input.asOfDate : null, quantity: toAmountString(quantity, 6), value: toAmountString(value) };
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'item.opening_stock_set', entityType: 'item', entityId: itemId, metadata: { name: item.name, ...facts, lines: lines.length } });
      await emitEvent(tx, ctx.organisationId, {
        eventType: StockEvents.openingStockSet.eventType,
        aggregateType: 'item',
        aggregateId: itemId,
        idempotencyKey: `${StockEvents.openingStockSet.eventType}:${itemId}:${randomUUID()}`,
        correlationId: ctx.actor.requestId,
        payload: facts,
      });
      return this.itemStock(txc, itemId);
    });
  }

  // ---- reading -------------------------------------------------------------------

  /** Stock of one item per warehouse (quantity, and the item's FIFO value shared by quantity), in transit, opening stock. */
  async itemStock(ctx: Pick<TxContext, 'db' | 'organisationId'>, itemId: string) {
    const item = await ctx.db.item.findFirst({ where: { id: itemId, organisationId: ctx.organisationId } });
    if (!item) throw notFound('Item');
    const rows = await this.repo.ofItem(ctx.db, ctx.organisationId, itemId);
    const warehouses = await ctx.db.warehouse.findMany({ where: { organisationId: ctx.organisationId }, orderBy: [{ isPrimary: 'desc' }, { nameKey: 'asc' }] });
    const position = stockPosition(rows);
    const byWarehouse = warehouses
      .map((w) => ({ warehouse: w, quantity: position.byWarehouse.get(w.id) ?? ZERO }))
      .filter((x) => x.warehouse.status === 'active' || !x.quantity.isZero() || rows.some((r) => r.warehouseId === x.warehouse.id));
    const shares = shareValue(position.value, [...byWarehouse.map((x) => x.quantity), position.inTransit]);
    const opening = rows.filter((r) => r.sourceType === 'opening');
    const reorderLevel = item.reorderLevel === null ? null : D(item.reorderLevel);
    return {
      itemId: item.id,
      itemName: item.name,
      unit: item.unit,
      trackInventory: item.trackInventory,
      reorderLevel: reorderLevel === null ? null : plain(reorderLevel),
      warehouses: byWarehouse.map((x, i) => ({
        warehouseId: x.warehouse.id,
        warehouseName: x.warehouse.name,
        isPrimary: x.warehouse.isPrimary,
        status: x.warehouse.status,
        quantity: qty(x.quantity),
        value: toAmountString(shares[i] ?? ZERO),
      })),
      inTransit: qty(position.inTransit),
      inTransitValue: toAmountString(shares[byWarehouse.length] ?? ZERO),
      stockOnHand: qty(position.onHand),
      totalQuantity: qty(position.quantity),
      totalValue: toAmountString(position.value),
      averageCost: position.quantity.gt(0) ? toAmountString(position.value.dividedBy(position.quantity), 4) : null,
      lowStock: item.trackInventory && reorderLevel !== null && position.onHand.lte(reorderLevel),
      opening:
        opening.length === 0
          ? null
          : {
              asOfDate: fromDbDate(opening[0]?.movementDate ?? new Date()),
              lines: opening.map((r) => ({
                warehouseId: r.warehouseId,
                warehouseName: warehouses.find((w) => w.id === r.warehouseId)?.name ?? '',
                quantity: qty(D(r.quantity)),
                unitCost: r.unitCost === null ? '0' : plain(r.unitCost),
                value: money(r.value),
              })),
            },
    };
  }

  /** Movement history of an item, newest first, with its source document. */
  async itemMovements(ctx: ServiceContext, itemId: string, f: { warehouseId?: string | undefined; from?: string | undefined; to?: string | undefined }, page: PageQuery) {
    const item = await ctx.db.item.findFirst({ where: { id: itemId, organisationId: ctx.organisationId }, select: { id: true } });
    if (!item) throw notFound('Item');
    return this.repo.page(
      ctx.db,
      ctx.organisationId,
      { itemId, warehouseId: f.warehouseId, from: f.from ? toDbDate(f.from) : undefined, to: f.to ? toDbDate(f.to) : undefined },
      offsetOf(page),
      page.pageSize,
    );
  }

  /** Stock on hand (all warehouses, excluding stock in transit) of each tracked item. */
  async onHand(ctx: Pick<TxContext, 'db' | 'organisationId'>, items: readonly Pick<Item, 'id' | 'trackInventory'>[]): Promise<Map<string, string>> {
    const ids = items.filter((i) => i.trackInventory).map((i) => i.id);
    if (ids.length === 0) return new Map();
    const rows = await this.repo.balances(ctx.db, ctx.organisationId, { itemIds: ids });
    const totals = new Map<string, Decimal>(ids.map((id) => [id, ZERO]));
    for (const r of rows) totals.set(r.itemId, (totals.get(r.itemId) ?? ZERO).plus(D(r.quantity)));
    return new Map([...totals].map(([id, q]) => [id, qty(q)]));
  }

  // ---- the engine ------------------------------------------------------------------

  /**
   * Applies a change to the movements of some items and brings values and
   * journals in line (see the class comment). Must run inside the caller's
   * transaction; everything is undone if anything is refused.
   */
  async applyChange(ctx: TxContext, change: StockChange): Promise<void> {
    const itemIds = [...new Set(change.itemIds)].sort();
    await this.repo.lockItems(ctx.db, ctx.organisationId, itemIds);
    await change.mutate();
    const touched = new Map<string, StockSourceRef>();
    if (!isTransfer(change.primary.type)) touched.set(refKey(change.primary), change.primary);
    const items = new Map((await ctx.db.item.findMany({ where: { organisationId: ctx.organisationId, id: { in: itemIds } } })).map((i) => [i.id, i]));

    for (const itemId of itemIds) {
      const item = items.get(itemId);
      if (!item) continue;
      const rows = await this.repo.ofItem(ctx.db, ctx.organisationId, itemId);
      if (rows.length === 0) continue;
      const movements = await this.toReplay(ctx, rows);
      const shortfall = firstShortfall(movements);
      if (shortfall) throw await this.insufficient(ctx, item, shortfall, rows);
      let result;
      try {
        result = replayFifo(movements);
      } catch (err) {
        if (err instanceof StockReplayError) throw await this.replayRefused(ctx, item, err, rows);
        throw err;
      }
      const changes: { id: string; value: string }[] = [];
      for (const r of rows) {
        if (isTransfer(r.sourceType)) continue;
        const value = result.values.get(r.id) ?? ZERO;
        if (value.eq(D(r.value))) continue;
        changes.push({ id: r.id, value: toAmountString(value) });
        const ref = { type: r.sourceType, id: r.sourceId };
        touched.set(refKey(ref), ref);
      }
      await this.repo.updateValues(ctx.db, ctx.organisationId, changes);
    }

    const lockDate = await settingsService.lockDateOf(ctx.db, ctx.organisationId);
    const ordered = [...touched.values()].sort((a, b) => refKey(a).localeCompare(refKey(b)));
    // Refuse before posting anything when a revalued source lies in the locked period.
    const plans = [];
    for (const ref of ordered) {
      const plan = await this.planJournal(ctx, ref);
      if (!plan) continue;
      const primary = refKey(ref) === refKey(change.primary);
      if (!primary && lockDate !== null) {
        const dates = [plan.date, plan.active ? fromDbDate(plan.active.entryDate) : null].filter((d): d is string => d !== null);
        const locked = dates.find((d) => d <= lockDate);
        if (locked) {
          throw businessRule(
            'stock_revaluation_locked',
            `This change alters the cost of stock on ${LABEL[ref.type]}${plan.number ? ` ${plan.number}` : ''} dated ${locked}, which is in the locked period (books locked up to ${lockDate}). Date this change after the lock date, or ask an administrator to reopen the period.`,
            { sourceType: ref.type, sourceId: ref.id, sourceNumber: plan.number, date: locked, lockDate },
          );
        }
      }
      plans.push({ ref, plan, primary });
    }
    for (const { ref, plan, primary } of plans) await this.postPlan(ctx, ref, plan, primary);
  }

  // ---- internals -------------------------------------------------------------------

  private async trackedItem(ctx: TxContext, itemId: string): Promise<Item> {
    const item = await ctx.db.item.findFirst({ where: { id: itemId, organisationId: ctx.organisationId } });
    if (!item) throw notFound('Item');
    if (!item.trackInventory) throw businessRule('item_not_tracked', `Item "${item.name}" does not track inventory. Turn on inventory tracking for it first.`);
    return item;
  }

  private async assignWarehouse(ctx: TxContext, type: StockDocumentType, id: string, warehouseId: string): Promise<void> {
    const where = { id, organisationId: ctx.organisationId };
    const data = { warehouseId };
    if (type === 'invoice') await ctx.db.invoice.updateMany({ where, data });
    else if (type === 'bill') await ctx.db.bill.updateMany({ where, data });
    else if (type === 'credit_note') await ctx.db.creditNote.updateMany({ where, data });
    else await ctx.db.vendorCredit.updateMany({ where, data });
  }

  /** Movements of one item as the FIFO replay sees them (returns linked to their invoice's movements). */
  private async toReplay(ctx: TxContext, rows: readonly MovementRow[]): Promise<ReplayMovement[]> {
    const creditNoteIds = [...new Set(rows.filter((r) => r.sourceType === 'credit_note').map((r) => r.sourceId))];
    const links =
      creditNoteIds.length === 0
        ? []
        : await ctx.db.creditNote.findMany({ where: { organisationId: ctx.organisationId, id: { in: creditNoteIds } }, select: { id: true, invoiceId: true } });
    const invoiceOf = new Map(links.map((l) => [l.id, l.invoiceId]));
    const invoiceMoves = new Map<string, string[]>();
    for (const r of rows) if (r.sourceType === 'invoice') invoiceMoves.set(r.sourceId, [...(invoiceMoves.get(r.sourceId) ?? []), r.id]);
    return rows.map((r) => {
      const quantity = D(r.quantity);
      const invoiceId = r.sourceType === 'credit_note' ? invoiceOf.get(r.sourceId) : null;
      return {
        id: r.id,
        date: fromDbDate(r.movementDate),
        kind: kindOf(r.sourceType, quantity),
        quantity,
        value: D(r.value),
        seq: r.createdAt.toISOString(),
        warehouseId: r.warehouseId,
        costFrom: invoiceId ? invoiceMoves.get(invoiceId) : undefined,
      };
    });
  }

  private async insufficient(ctx: TxContext, item: Item, s: WarehouseShortfall, rows: readonly MovementRow[]) {
    const w = await ctx.db.warehouse.findFirst({ where: { id: s.warehouseId, organisationId: ctx.organisationId }, select: { name: true } });
    const m = rows.find((r) => r.id === s.movementId);
    const by = m ? ` (${LABEL[m.sourceType]}${m.sourceNumber ? ` ${m.sourceNumber}` : ''})` : '';
    const shortBy = qty(s.shortBy);
    return businessRule(
      'insufficient_stock',
      `Not enough stock of "${item.name}" in ${w?.name ?? 'the warehouse'} on ${s.date}${by}: ${shortBy}${item.unit ? ` ${item.unit}` : ''} short. Stock can never go below zero.`,
      { itemId: item.id, itemName: item.name, warehouseId: s.warehouseId, warehouseName: w?.name ?? null, date: s.date, shortBy, sourceType: m?.sourceType ?? null, sourceNumber: m?.sourceNumber ?? null },
    );
  }

  private async replayRefused(ctx: TxContext, item: Item, err: StockReplayError, rows: readonly MovementRow[]) {
    const m = rows.find((r) => r.id === err.movementId);
    if (err.problem === 'insufficient' && m) return this.insufficient(ctx, item, { movementId: m.id, warehouseId: m.warehouseId, date: err.date, shortBy: err.shortBy }, rows);
    if (err.problem === 'no_stock_for_value') {
      return businessRule('stock_not_on_hand', `"${item.name}" has no stock on hand on ${err.date}, so its value cannot be adjusted.`, { itemId: item.id, itemName: item.name, date: err.date });
    }
    return businessRule('stock_value_below_zero', `This would take the value of "${item.name}" below zero on ${err.date} (by ${toAmountString(err.shortBy)}).`, {
      itemId: item.id,
      itemName: item.name,
      date: err.date,
      shortBy: toAmountString(err.shortBy),
    });
  }

  /** The journal a source should have now, compared with the one it has; null when they agree. */
  private async planJournal(ctx: TxContext, ref: StockSourceRef): Promise<JournalPlan | null> {
    if (isTransfer(ref.type)) return null;
    const sourceType = STOCK_JOURNAL_SOURCE[ref.type];
    const movements = await this.repo.ofSource(ctx.db, ctx.organisationId, ref.type, ref.id);
    const desired = await this.journalNets(ctx, ref, movements);
    const active = await postingService.activePostingFor(ctx, sourceType, ref.id);
    const current = new Map<string, Decimal>();
    for (const l of active?.lines ?? []) addTo(current, l.accountId, D(l.debit).minus(D(l.credit)));
    if (sameNets(desired, current)) return null;
    const first = movements[0];
    return {
      sourceType,
      desired,
      active,
      date: first ? fromDbDate(first.movementDate) : active ? fromDbDate(active.entryDate) : null,
      number: first?.sourceNumber ?? active?.sourceNumber ?? null,
      itemName: ref.type === 'opening' ? ((await ctx.db.item.findFirst({ where: { id: ref.id, organisationId: ctx.organisationId }, select: { name: true } }))?.name ?? null) : null,
    };
  }

  private async postPlan(ctx: TxContext, ref: StockSourceRef, plan: JournalPlan, primary: boolean): Promise<void> {
    const revision = await ctx.db.journalEntry.count({ where: { organisationId: ctx.organisationId, sourceType: plan.sourceType, sourceId: ref.id, reversalOfId: null } });
    const what = ref.type === 'opening' ? `opening stock of ${plan.itemName ?? 'item'}` : `${LABEL[ref.type]} ${plan.number ?? ''}`.trim();
    if (plan.active) {
      await postingService.reverse(ctx, plan.active.id, {
        date: fromDbDate(plan.active.entryDate),
        reason: plan.desired.size > 0 ? `stock value of ${what} changed` : `stock of ${what} removed`,
        idempotencyKey: `stock:${ref.type}:${ref.id}:r${String(revision)}:reversed`,
      });
    }
    let journalEntryId: string | null = null;
    if (plan.desired.size > 0 && plan.date) {
      const lines: PostingLineInput[] = [...plan.desired]
        .sort(([a, x], [b, y]) => (x.isNegative() === y.isNegative() ? a.localeCompare(b) : x.isNegative() ? 1 : -1))
        .map(([accountId, net]) => (net.isNegative() ? { accountId, credit: toAmountString(net.negated()) } : { accountId, debit: toAmountString(net) }));
      const posted = await postingService.post(
        ctx,
        {
          sourceModule: 'inventory',
          sourceType: plan.sourceType,
          sourceId: ref.id,
          sourceNumber: plan.number,
          idempotencyKey: `stock:${ref.type}:${ref.id}:r${String(revision + 1)}`,
          transactionDate: plan.date,
          description: `${JOURNAL_TITLE[ref.type as JournalSource]} ${what}${revision > 0 ? ' (revalued)' : ''}`,
          lines,
        },
        { allowInactiveAccounts: !primary },
      );
      journalEntryId = posted.journalEntryId;
    }
    if (!primary) {
      await auditService.record(ctx.db, ctx.organisationId, ctx.actor, {
        action: 'stock.revalued',
        entityType: ref.type === 'opening' ? 'item' : ref.type,
        entityId: ref.id,
        metadata: { sourceNumber: plan.number, journalEntryId, reversed: plan.active?.id ?? null },
      });
      await emitEvent(ctx.db, ctx.organisationId, {
        eventType: StockEvents.stockRevalued.eventType,
        aggregateType: 'stock_document',
        aggregateId: ref.id,
        idempotencyKey: `stock:${ref.type}:${ref.id}:revalued:r${String(revision + 1)}`,
        correlationId: ctx.actor.requestId,
        payload: { sourceType: ref.type, sourceId: ref.id, sourceNumber: plan.number, journalEntryId },
      });
    }
  }

  /**
   * Net amount per account (debit positive) of a source's stock journal:
   * every movement adds its value to the item's inventory account and takes
   * it from the source's counter account.
   */
  private async journalNets(ctx: TxContext, ref: StockSourceRef, movements: readonly MovementRow[]): Promise<Map<string, Decimal>> {
    const nets = new Map<string, Decimal>();
    if (movements.length === 0) return nets;
    const items = new Map(
      (await ctx.db.item.findMany({ where: { organisationId: ctx.organisationId, id: { in: [...new Set(movements.map((m) => m.itemId))] } } })).map((i) => [i.id, i]),
    );
    const system = await this.systemAccounts(ctx);
    const inventoryOf = (i: Item) => i.inventoryAccountId ?? system.inventory;
    const cogsOf = (i: Item) => i.purchaseAccountId ?? system.cogs;
    let counter: (m: MovementRow, item: Item) => string;
    switch (ref.type) {
      case 'opening':
        counter = () => system.openingOffset;
        break;
      case 'invoice':
      case 'credit_note':
        counter = (_m, item) => cogsOf(item);
        break;
      case 'bill':
      case 'vendor_credit': {
        const lineIds = movements.map((m) => m.sourceLineId).filter((x): x is string => x !== null);
        const lines =
          ref.type === 'bill'
            ? await ctx.db.billLine.findMany({ where: { organisationId: ctx.organisationId, id: { in: lineIds } }, select: { id: true, accountId: true } })
            : await ctx.db.vendorCreditLine.findMany({ where: { organisationId: ctx.organisationId, id: { in: lineIds } }, select: { id: true, accountId: true } });
        const accountOf = new Map(lines.map((l) => [l.id, l.accountId]));
        counter = (m) => {
          const a = m.sourceLineId ? accountOf.get(m.sourceLineId) : undefined;
          if (!a) throw new Error(`stock: ${ref.type} line ${String(m.sourceLineId)} not found`);
          return a;
        };
        break;
      }
      case 'adjustment': {
        const adj = await ctx.db.inventoryAdjustment.findFirst({ where: { id: ref.id, organisationId: ctx.organisationId }, select: { accountId: true } });
        if (!adj) throw new Error(`stock: adjustment ${ref.id} not found`);
        counter = () => adj.accountId;
        break;
      }
      default:
        return nets;
    }
    for (const m of movements) {
      const item = items.get(m.itemId);
      if (!item) throw new Error(`stock: item ${m.itemId} not found`);
      const value = D(m.value);
      addTo(nets, inventoryOf(item), value);
      addTo(nets, counter(m, item), value.negated());
    }
    for (const [k, v] of nets) if (v.isZero()) nets.delete(k);
    return nets;
  }

  private async systemAccounts(ctx: TxContext) {
    const [inventory, cogs, openingOffset] = [
      await accountService.bySystemKey(ctx.db, ctx.organisationId, 'inventory_asset'),
      await accountService.bySystemKey(ctx.db, ctx.organisationId, 'cost_of_goods_sold'),
      await accountService.bySystemKey(ctx.db, ctx.organisationId, 'opening_balance_offset'),
    ];
    return { inventory: inventory.id, cogs: cogs.id, openingOffset: openingOffset.id };
  }
}

const JOURNAL_TITLE: Record<JournalSource, string> = {
  opening: 'Stock:',
  bill: 'Stock received on',
  invoice: 'Cost of goods sold on',
  credit_note: 'Stock returned by the customer on',
  vendor_credit: 'Stock returned to the vendor on',
  adjustment: 'Stock value of',
};

function kindOf(type: StockMovementSource, quantity: Decimal): MovementKind {
  switch (type) {
    case 'opening':
    case 'bill':
      return 'in';
    case 'invoice':
    case 'vendor_credit':
      return 'out';
    case 'credit_note':
      return 'return';
    case 'transfer_out':
      return 'transfer_out';
    case 'transfer_in':
      return 'transfer_in';
    case 'adjustment':
      return quantity.isZero() ? 'value' : quantity.gt(0) ? 'in' : 'out';
  }
}

function addTo(map: Map<string, Decimal>, key: string, amount: Decimal): void {
  map.set(key, (map.get(key) ?? ZERO).plus(amount));
}

function sameNets(a: Map<string, Decimal>, b: Map<string, Decimal>): boolean {
  const keys = new Set([...a.keys(), ...b.keys()]);
  for (const k of keys) if (!(a.get(k) ?? ZERO).eq(b.get(k) ?? ZERO)) return false;
  return true;
}

/** Quantity for the API: decimal without trailing zeros. */
export function qty(d: Decimal): string {
  return plain(d);
}

/**
 * Position of one item from its movements (optionally up to a date):
 * quantity per warehouse, in transit (left one warehouse, not yet received),
 * stock on hand (in warehouses), total (on hand + in transit) and FIFO value.
 */
export function stockPosition(rows: readonly MovementRow[], asOf?: string) {
  const byWarehouse = new Map<string, Decimal>();
  let total = ZERO;
  let onHand = ZERO;
  let value = ZERO;
  for (const r of rows) {
    if (asOf !== undefined && fromDbDate(r.movementDate) > asOf) continue;
    const q = D(r.quantity);
    byWarehouse.set(r.warehouseId, (byWarehouse.get(r.warehouseId) ?? ZERO).plus(q));
    onHand = onHand.plus(q);
    if (!isTransfer(r.sourceType)) total = total.plus(q);
    value = value.plus(D(r.value));
  }
  return { byWarehouse, onHand, inTransit: total.minus(onHand), quantity: total, value };
}

/** Shares a value across quantities (largest remainder, exact to the paisa). */
export function shareValue(value: Decimal, quantities: readonly Decimal[]): Decimal[] {
  const weights = quantities.map((q) => (q.isNegative() ? ZERO : q));
  if (weights.every((w) => w.isZero())) return quantities.map(() => ZERO);
  return allocate(value, weights);
}

export const stockService = new StockService();
export type { Warehouse };
