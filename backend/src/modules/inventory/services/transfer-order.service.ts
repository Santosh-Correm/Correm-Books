import { businessRule, invalidTransition, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { dec } from '../../../common/money/money.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, fromDbDateOrNull, plain, toDbDate, todayIst } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Prisma } from '../../../generated/tenant/client.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';
import { StockEvents } from '../events/stock.events.js';
import { TransferOrderRepository, type TransferFilter, type TransferOrderFull } from '../repositories/transfer-order.repository.js';
import type { TransferCreateInput, TransferUpdateInput } from '../validators/stock.schema.js';
import { stockService } from './stock.service.js';
import { warehouseService } from './warehouse.service.js';

registerUniqueConstraint('transfer_orders_number_key', 'A transfer order with this number already exists.', 'transferNumber');

const ENTITY = 'Transfer order';

/**
 * Module 7 — transfer orders: move stock of tracked items between two active
 * warehouses. Nothing is posted (valuation is per item across warehouses).
 *
 *   draft → in_transit (initiate: out of the source on the transfer date)
 *         → transferred (receive: into the destination on the received date)
 *   draft → transferred (transfer: both on the transfer date)
 *   in_transit | transferred → void (movements removed; refused if that would
 *   leave a warehouse below zero on any date)
 */
export class TransferOrderService {
  constructor(private readonly repo = new TransferOrderRepository()) {}

  async create(ctx: ServiceContext, input: TransferCreateInput): Promise<TransferOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const prepared = await this.prepare(txc, input);
      const transferNumber = input.transferNumber ?? (await settingsService.nextNumber(txc, 'transfer_order'));
      const to = await this.repo.create(tx, { ...prepared.header, organisationId: ctx.organisationId, transferNumber, status: 'draft' }, prepared.lines(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'transfer_order.created', entityType: 'transfer_order', entityId: to.id, metadata: { transferNumber, lines: to.lines.length } });
      return to;
    });
  }

  async update(ctx: ServiceContext, id: string, input: TransferUpdateInput): Promise<TransferOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      if (before.status !== 'draft') throw invalidTransition(ENTITY, before.status, 'edited (only drafts can be edited; void it instead)');
      const merged: TransferCreateInput = {
        transferDate: input.transferDate ?? fromDbDate(before.transferDate),
        fromWarehouseId: input.fromWarehouseId ?? before.fromWarehouseId,
        toWarehouseId: input.toWarehouseId ?? before.toWarehouseId,
        reason: input.reason === undefined ? before.reason : input.reason,
        lines: input.lines ?? before.lines.map((l) => ({ itemId: l.itemId, quantity: plain(l.quantity), description: l.description })),
      };
      const prepared = await this.prepare(txc, merged);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { ...prepared.header, ...(input.transferNumber ? { transferNumber: input.transferNumber } : {}) }), true, ENTITY);
      await this.repo.replaceLines(tx, ctx.organisationId, id, prepared.lines(ctx.organisationId));
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'transfer_order.updated', entityType: 'transfer_order', entityId: id, metadata: { transferNumber: before.transferNumber } });
      return this.get(txc, id);
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const to = await this.locked(txc, id);
      if (!(await this.repo.delete(tx, ctx.organisationId, id))) throw invalidTransition(ENTITY, to.status, 'deleted (only drafts can be deleted; void it instead)');
      await recordLifecycle.deleted(txc, 'transfer_order', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'transfer_order.deleted', entityType: 'transfer_order', entityId: id, metadata: { transferNumber: to.transferNumber } });
    });
  }

  /** The stock leaves the source warehouse on the transfer date (draft → in transit). */
  async initiate(ctx: ServiceContext, id: string, version: number): Promise<TransferOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const to = await this.ready(txc, id, version, 'in transit');
      await this.move(txc, to, ['transfer_out']);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'in_transit', initiatedAt: new Date() }), true, ENTITY);
      return this.transitioned(txc, id, 'transfer_order.initiated', StockEvents.transferInitiated.eventType);
    });
  }

  /** The stock arrives in the destination warehouse (in transit → transferred). */
  async receive(ctx: ServiceContext, id: string, input: { version: number; receivedDate?: string | undefined }): Promise<TransferOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const to = await this.locked(txc, id);
      if (to.status !== 'in_transit') throw invalidTransition(ENTITY, to.status, 'transferred');
      if (to.version !== input.version) assertVersionedUpdate(0, true, ENTITY);
      const receivedDate = input.receivedDate ?? todayIst();
      if (receivedDate < fromDbDate(to.transferDate)) {
        throw businessRule('received_before_transfer', `The stock cannot arrive before it left (${fromDbDate(to.transferDate)}).`, { transferDate: fromDbDate(to.transferDate) });
      }
      await warehouseService.requireActive(txc, to.toWarehouseId, 'Destination');
      await this.move(txc, { ...to, receivedDate: toDbDate(receivedDate) }, ['transfer_in']);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { status: 'transferred', receivedDate: toDbDate(receivedDate), receivedAt: new Date() }), true, ENTITY);
      return this.transitioned(txc, id, 'transfer_order.received', StockEvents.transferReceived.eventType);
    });
  }

  /** Initiates and receives in one step, both on the transfer date (draft → transferred). */
  async transfer(ctx: ServiceContext, id: string, version: number): Promise<TransferOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const to = await this.ready(txc, id, version, 'transferred');
      await this.move(txc, { ...to, receivedDate: to.transferDate }, ['transfer_out', 'transfer_in']);
      const now = new Date();
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status: 'transferred', receivedDate: to.transferDate, initiatedAt: now, receivedAt: now }), true, ENTITY);
      return this.transitioned(txc, id, 'transfer_order.transferred', StockEvents.transferReceived.eventType);
    });
  }

  /** Removes the transfer's movements (refused when a warehouse would go below zero) and voids it. */
  async void(ctx: ServiceContext, id: string, input: { version: number; reason: string }): Promise<TransferOrderFull> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const to = await this.locked(txc, id);
      if (to.status !== 'in_transit' && to.status !== 'transferred') throw invalidTransition(ENTITY, to.status, to.status === 'draft' ? 'void (delete the draft instead)' : 'void');
      if (to.version !== input.version) assertVersionedUpdate(0, true, ENTITY);
      await stockService.applyChange(txc, {
        itemIds: to.lines.map((l) => l.itemId),
        primary: { type: 'transfer_out', id },
        mutate: async () => {
          await tx.stockMovement.deleteMany({ where: { organisationId: ctx.organisationId, sourceType: { in: ['transfer_out', 'transfer_in'] }, sourceId: id } });
        },
      });
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, input.version, { status: 'void', voidedAt: new Date(), voidReason: input.reason }), true, ENTITY);
      return this.transitioned(txc, id, 'transfer_order.voided', StockEvents.transferVoided.eventType, { reason: input.reason });
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<TransferOrderFull> {
    const to = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!to) throw notFound(ENTITY);
    return to;
  }

  list(ctx: ServiceContext, f: TransferFilter, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, offsetOf(page), page.pageSize);
  }

  // ---- internals ----------------------------------------------------------------

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<TransferOrderFull> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound(ENTITY);
    return this.get(ctx, id);
  }

  /** A draft about to move stock: re-validated (warehouses and items may have changed since it was saved). */
  private async ready(ctx: TxContext, id: string, version: number, to: string): Promise<TransferOrderFull> {
    const t = await this.locked(ctx, id);
    if (t.status !== 'draft') throw invalidTransition(ENTITY, t.status, to);
    if (t.version !== version) assertVersionedUpdate(0, true, ENTITY);
    await this.prepare(ctx, {
      transferDate: fromDbDate(t.transferDate),
      fromWarehouseId: t.fromWarehouseId,
      toWarehouseId: t.toWarehouseId,
      lines: t.lines.map((l) => ({ itemId: l.itemId, quantity: plain(l.quantity) })),
    });
    return t;
  }

  /** Inserts the transfer's movements of the given kinds and checks every warehouse stays at or above zero. */
  private async move(ctx: TxContext, t: TransferOrderFull, kinds: ('transfer_out' | 'transfer_in')[]): Promise<void> {
    const rows: Prisma.StockMovementCreateManyInput[] = [];
    for (const kind of kinds) {
      const out = kind === 'transfer_out';
      const date = out ? t.transferDate : t.receivedDate;
      if (!date) throw new Error('transfer: received date missing');
      for (const l of t.lines) {
        const quantity = dec(plain(l.quantity));
        rows.push({
          organisationId: ctx.organisationId,
          itemId: l.itemId,
          warehouseId: out ? t.fromWarehouseId : t.toWarehouseId,
          movementDate: date,
          sourceType: kind,
          sourceId: t.id,
          sourceLineId: l.id,
          sourceNumber: t.transferNumber,
          quantity: plain(out ? quantity.negated() : quantity),
          unitCost: null,
          value: '0',
        });
      }
    }
    await stockService.applyChange(ctx, {
      itemIds: t.lines.map((l) => l.itemId),
      primary: { type: kinds[0] ?? 'transfer_out', id: t.id },
      mutate: async () => {
        await ctx.db.stockMovement.createMany({ data: rows });
      },
    });
  }

  private async prepare(ctx: TxContext, input: TransferCreateInput) {
    if (input.fromWarehouseId === input.toWarehouseId) throw businessRule('transfer_same_warehouse', 'Choose two different warehouses.');
    const from = await warehouseService.requireActive(ctx, input.fromWarehouseId, 'Source warehouse');
    const to = await warehouseService.requireActive(ctx, input.toWarehouseId, 'Destination warehouse');
    const itemIds = input.lines.map((l) => l.itemId);
    if (new Set(itemIds).size !== itemIds.length) throw businessRule('transfer_duplicate_item', 'Each item can appear on one line of a transfer order only.');
    const items = new Map((await ctx.db.item.findMany({ where: { organisationId: ctx.organisationId, id: { in: itemIds } } })).map((i) => [i.id, i]));
    const lines = input.lines.map((l, i) => {
      const n = String(i + 1);
      const item = items.get(l.itemId);
      if (!item) throw businessRule('item_unknown', `Line ${n}: the item does not exist.`, { line: i + 1 });
      if (!item.trackInventory) throw businessRule('item_not_tracked', `Line ${n}: "${item.name}" does not track inventory.`, { line: i + 1 });
      if (item.status !== 'active') throw businessRule('item_inactive', `Line ${n}: item "${item.name}" is inactive.`, { line: i + 1 });
      if (!dec(l.quantity).gt(0)) throw businessRule('quantity_required', `Line ${n}: the quantity must be greater than zero.`, { line: i + 1 });
      return { itemId: item.id, quantity: l.quantity, description: l.description ?? null };
    });
    return {
      header: { transferDate: toDbDate(input.transferDate ?? todayIst()), fromWarehouseId: from.id, toWarehouseId: to.id, reason: input.reason ?? null },
      lines: (organisationId: number) => lines.map((l, i) => ({ ...l, organisationId, lineNumber: i + 1 })),
    };
  }

  private async transitioned(ctx: TxContext, id: string, action: string, eventType: string, metadata: Record<string, unknown> = {}): Promise<TransferOrderFull> {
    const after = await this.get(ctx, id);
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action, entityType: 'transfer_order', entityId: id, metadata: { transferNumber: after.transferNumber, ...metadata } });
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'transfer_order',
      aggregateId: id,
      idempotencyKey: `transfer_order:${id}:${after.status}`,
      correlationId: ctx.actor.requestId,
      payload: {
        transferOrderId: id,
        transferNumber: after.transferNumber,
        fromWarehouseId: after.fromWarehouseId,
        toWarehouseId: after.toWarehouseId,
        transferDate: fromDbDate(after.transferDate),
        receivedDate: fromDbDateOrNull(after.receivedDate),
        status: after.status,
      },
    });
    return after;
  }
}

export const transferOrderService = new TransferOrderService();
