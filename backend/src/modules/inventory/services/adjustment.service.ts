import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { ZERO, dec, roundTo, toAmountString } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, plain, plainOrNull, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Account, Prisma } from '../../../generated/tenant/client.js';
import { accountService } from '../../accounting/index.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';
import { StockEvents } from '../events/stock.events.js';
import { AdjustmentRepository, type AdjustmentFilter, type AdjustmentFull } from '../repositories/adjustment.repository.js';
import type { AdjustmentCreateInput, AdjustmentUpdateInput } from '../validators/stock.schema.js';
import { stockService } from './stock.service.js';
import { warehouseService } from './warehouse.service.js';

registerUniqueConstraint('inventory_adjustments_number_key', 'An inventory adjustment with this number already exists.', 'adjustmentNumber');

const ENTITY = 'Inventory adjustment';

/** Reasons the form offers (any text up to 200 characters is accepted). */
export const ADJUSTMENT_REASONS = ['Damaged goods', 'Stolen goods', 'Stock written off', 'Stocktaking result', 'Inventory revaluation', 'Other'] as const;

/** Subtypes that can never be the other side of a stock adjustment (sub-ledgers, money accounts, stock itself). */
const NOT_FOR_ADJUSTMENT = new Set(['accounts_receivable', 'accounts_payable', 'bank', 'cash', 'credit_card', 'stock']);
const TAX_KEYS = new Set(['input_cgst', 'input_sgst', 'input_igst', 'output_cgst', 'output_sgst', 'output_igst', 'reverse_charge_payable', 'tds_receivable', 'tds_payable']);

/**
 * Module 7 — inventory adjustments (Zoho-like): change the quantity on hand
 * (damage, theft, stocktaking) or the value of the stock on hand
 * (revaluation) of tracked items in one warehouse, against an account
 * (default Cost of Goods Sold).
 *
 *   draft → adjusted (stock changed and posted) → void (stock and posting undone)
 *
 * Quantity increase:  Dr item inventory account / Cr account   quantity × unit cost
 * Quantity decrease:  Dr account / Cr item inventory account   FIFO value (revalued when earlier stock changes)
 * Value change:       Dr/Cr item inventory account vs account  the change
 */
export class AdjustmentService {
  constructor(private readonly repo = new AdjustmentRepository()) {}

  async create(ctx: ServiceContext, input: AdjustmentCreateInput): Promise<AdjustmentFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input);
      const adjustmentNumber = input.adjustmentNumber ?? (await settingsService.nextNumber(txc, 'inventory_adjustment'));
      const adj = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, adjustmentNumber, status: 'draft' }, prepared.lines(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: 'inventory_adjustment.created',
        entityType: 'inventory_adjustment',
        entityId: adj.id,
        metadata: { adjustmentNumber, mode: adj.mode, lines: adj.lines.length },
      });
      return adj;
    });
  }

  async update(ctx: ServiceContext, id: string, input: AdjustmentUpdateInput): Promise<AdjustmentFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition(ENTITY, before.status, 'edited (only drafts can be edited; void it instead)');
      const merged: AdjustmentCreateInput = {
        adjustmentDate: input.adjustmentDate ?? fromDbDate(before.adjustmentDate),
        mode: input.mode ?? before.mode,
        warehouseId: input.warehouseId ?? before.warehouseId,
        accountId: input.accountId ?? before.accountId,
        reason: input.reason ?? before.reason,
        reference: input.reference === undefined ? before.reference : input.reference,
        description: input.description === undefined ? before.description : input.description,
        lines:
          input.lines ??
          before.lines.map((l) => ({
            itemId: l.itemId,
            quantityAdjusted: plain(l.quantityAdjusted),
            unitCost: plainOrNull(l.unitCost),
            valueAdjusted: toAmountString(dec(plain(l.valueAdjusted))),
            description: l.description,
          })),
      };
      const prepared = await this.prepare(txc, merged);
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, ...(input.adjustmentNumber ? { adjustmentNumber: input.adjustmentNumber } : {}) }),
        true,
        ENTITY,
      );
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lines(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'inventory_adjustment.updated', entityType: 'inventory_adjustment', entityId: id, metadata: { adjustmentNumber: before.adjustmentNumber } });
      return this.get(txc, id);
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const adj = await this.locked(txc, id);
      if (!(await this.repo.delete(tx, ctx.organisationId, id))) throw invalidTransition(ENTITY, adj.status, 'deleted (only drafts can be deleted; void it instead)');
      await recordLifecycle.deleted(txc, 'inventory_adjustment', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'inventory_adjustment.deleted', entityType: 'inventory_adjustment', entityId: id, metadata: { adjustmentNumber: adj.adjustmentNumber } });
    });
  }

  /** Changes the stock and posts the adjustment (draft → adjusted). */
  async adjust(ctx: ServiceContext, id: string, version: number): Promise<AdjustmentFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const adj = await this.locked(txc, id);
      if (adj.status !== 'draft') throw invalidTransition(ENTITY, adj.status, 'adjusted');
      if (adj.version !== version) assertVersionedUpdate(0, true, ENTITY);
      // Items, warehouse and account may have changed since the draft was saved.
      await this.prepare(txc, {
        adjustmentDate: fromDbDate(adj.adjustmentDate),
        mode: adj.mode,
        warehouseId: adj.warehouseId,
        accountId: adj.accountId,
        reason: adj.reason,
        lines: adj.lines.map((l) => ({ itemId: l.itemId, quantityAdjusted: plain(l.quantityAdjusted), unitCost: plainOrNull(l.unitCost), valueAdjusted: toAmountString(dec(plain(l.valueAdjusted))) })),
      });
      const rows: Prisma.StockMovementCreateManyInput[] = adj.lines.map((l) => {
        const quantity = dec(plain(l.quantityAdjusted));
        const base = {
          organisationId: ctx.organisationId,
          itemId: l.itemId,
          warehouseId: adj.warehouseId,
          movementDate: adj.adjustmentDate,
          sourceType: 'adjustment' as const,
          sourceId: adj.id,
          sourceLineId: l.id,
          sourceNumber: adj.adjustmentNumber,
        };
        if (adj.mode === 'value') return { ...base, quantity: '0', unitCost: null, value: toAmountString(dec(plain(l.valueAdjusted))) };
        if (quantity.gt(0)) {
          const unitCost = l.unitCost === null ? ZERO : dec(plain(l.unitCost));
          return { ...base, quantity: plain(quantity), unitCost: plain(unitCost), value: toAmountString(roundTo(quantity.times(unitCost), 2)) };
        }
        return { ...base, quantity: plain(quantity), unitCost: null, value: '0' };
      });
      await stockService.applyChange(txc, { itemIds: adj.lines.map((l) => l.itemId), primary: { type: 'adjustment', id }, mutate: () => insertAll(txc, rows) });
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'adjusted', adjustedAt: new Date() }), true, ENTITY);
      return this.transitioned(txc, id, 'inventory_adjustment.adjusted', StockEvents.adjustmentAdjusted.eventType);
    });
  }

  /** Undoes an adjustment: its movements are removed (refused if stock would go negative) and its posting reversed. */
  async void(ctx: ServiceContext, id: string, input: { version: number; reason: string }): Promise<AdjustmentFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const adj = await this.locked(txc, id);
      if (adj.status !== 'adjusted') throw invalidTransition(ENTITY, adj.status, adj.status === 'draft' ? 'void (delete the draft instead)' : 'void');
      if (adj.version !== input.version) assertVersionedUpdate(0, true, ENTITY);
      await stockService.applyChange(txc, {
        itemIds: adj.lines.map((l) => l.itemId),
        primary: { type: 'adjustment', id },
        mutate: async () => {
          await tx.stockMovement.deleteMany({ where: { organisationId: ctx.organisationId, sourceType: 'adjustment', sourceId: id } });
        },
      });
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { status: 'void', voidedAt: new Date(), voidReason: input.reason }), true, ENTITY);
      return this.transitioned(txc, id, 'inventory_adjustment.voided', StockEvents.adjustmentVoided.eventType, { reason: input.reason });
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<AdjustmentFull> {
    const adj = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!adj) throw notFound(ENTITY);
    return adj;
  }

  list(ctx: ServiceContext, f: AdjustmentFilter, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  /** Values posted for each line of an adjusted adjustment (from its movements). */
  async postedValues(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<Map<string, string>> {
    const rows = await ctx.db.stockMovement.findMany({ where: { organisationId: ctx.organisationId, sourceType: 'adjustment', sourceId: id }, select: { sourceLineId: true, value: true } });
    return new Map(rows.filter((r) => r.sourceLineId !== null).map((r) => [r.sourceLineId as string, toAmountString(dec(plain(r.value)))]));
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<AdjustmentFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound(ENTITY);
    return this.get(ctx, id);
  }

  /** Validates items, warehouse, account and the lines of the chosen mode; returns header and line rows. */
  private async prepare(ctx: TxContext, input: AdjustmentCreateInput) {
    const warehouse = input.warehouseId ? await warehouseService.requireActive(ctx, input.warehouseId) : await warehouseService.ensurePrimary(ctx);
    const account = await this.requireAccount(ctx, input.accountId ?? (await accountService.bySystemKey(ctx.db, ctx.organisationId, 'cost_of_goods_sold')).id);
    const itemIds = input.lines.map((l) => l.itemId);
    if (new Set(itemIds).size !== itemIds.length) throw businessRule('adjustment_duplicate_item', 'Each item can appear on one line of an adjustment only.');
    const items = new Map((await ctx.db.item.findMany({ where: { organisationId: ctx.organisationId, id: { in: itemIds } } })).map((i) => [i.id, i]));
    const lines = input.lines.map((l, i) => {
      const n = String(i + 1);
      const item = items.get(l.itemId);
      if (!item) throw businessRule('item_unknown', `Line ${n}: the item does not exist.`, { line: i + 1 });
      if (!item.trackInventory) throw businessRule('item_not_tracked', `Line ${n}: "${item.name}" does not track inventory.`, { line: i + 1 });
      if (item.status !== 'active') throw businessRule('item_inactive', `Line ${n}: item "${item.name}" is inactive.`, { line: i + 1 });
      const quantity = dec(l.quantityAdjusted ?? '0');
      const value = dec(l.valueAdjusted ?? '0');
      if (input.mode === 'quantity') {
        if (!value.isZero()) throw businessRule('adjustment_mode_mismatch', `Line ${n}: a quantity adjustment does not take a value change.`, { line: i + 1 });
        if (quantity.isZero()) throw businessRule('adjustment_line_empty', `Line ${n}: enter the quantity adjusted (negative to decrease).`, { line: i + 1 });
        let unitCost: string | null = null;
        if (quantity.gt(0)) {
          unitCost = l.unitCost ?? plainOrNull(item.purchasePrice);
          if (unitCost === null) throw businessRule('unit_cost_required', `Line ${n}: enter the cost per unit of the stock added ("${item.name}" has no purchase price).`, { line: i + 1 });
        }
        return { itemId: item.id, quantityAdjusted: plain(quantity), unitCost, valueAdjusted: '0', description: l.description ?? null };
      }
      if (!quantity.isZero()) throw businessRule('adjustment_mode_mismatch', `Line ${n}: a value adjustment does not change the quantity.`, { line: i + 1 });
      if (value.isZero()) throw businessRule('adjustment_line_empty', `Line ${n}: enter the change of value (negative to decrease).`, { line: i + 1 });
      return { itemId: item.id, quantityAdjusted: '0', unitCost: null, valueAdjusted: toAmountString(value), description: l.description ?? null };
    });
    return {
      header: {
        adjustmentDate: toDbDate(input.adjustmentDate ?? todayIst()),
        mode: input.mode,
        warehouseId: warehouse.id,
        accountId: account.id,
        reason: input.reason.trim(),
        reference: input.reference ?? null,
        description: input.description ?? null,
      },
      lines: (organisationId: number) => lines.map((l, i) => ({ ...l, organisationId, lineNumber: i + 1 })),
    };
  }

  private async requireAccount(ctx: TxContext, id: string): Promise<Account> {
    const a = await accountService.get(ctx.db, ctx.organisationId, id).catch(() => null);
    if (!a) throw businessRule('account_unknown', 'Adjustment account: the account does not exist.');
    if (!a.isActive) throw businessRule('account_inactive', `Adjustment account: "${a.name}" is inactive.`);
    if (NOT_FOR_ADJUSTMENT.has(a.subtype) || (a.systemKey !== null && TAX_KEYS.has(a.systemKey))) {
      throw businessRule('account_not_allowed', `Adjustment account: "${a.name}" cannot be used for stock adjustments (choose an expense, income or other account such as Cost of Goods Sold).`);
    }
    return a;
  }

  private async transitioned(ctx: TxContext, id: string, action: string, eventType: string, metadata: Record<string, unknown> = {}): Promise<AdjustmentFull> {
    const after = await this.get(ctx, id);
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action, entityType: 'inventory_adjustment', entityId: id, metadata: { adjustmentNumber: after.adjustmentNumber, ...metadata } });
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'inventory_adjustment',
      aggregateId: id,
      idempotencyKey: `inventory_adjustment:${id}:${after.status}`,
      correlationId: ctx.actor.requestId,
      payload: { adjustmentId: id, adjustmentNumber: after.adjustmentNumber, mode: after.mode, adjustmentDate: fromDbDate(after.adjustmentDate), warehouseId: after.warehouseId, status: after.status },
    });
    return after;
  }
}

async function insertAll(ctx: TxContext, rows: Prisma.StockMovementCreateManyInput[]): Promise<void> {
  if (rows.length > 0) await ctx.db.stockMovement.createMany({ data: rows });
}

export const adjustmentService = new AdjustmentService();
