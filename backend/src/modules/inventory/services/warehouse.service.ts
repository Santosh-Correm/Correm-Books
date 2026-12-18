import { businessRule, conflict, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { ZERO, dec } from '../../../common/money/money.js';
import { nameKey, plain } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Warehouse } from '../../../generated/tenant/client.js';
import { auditService, diffFields } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { StockEvents } from '../events/stock.events.js';
import { StockRepository } from '../repositories/stock.repository.js';
import { WarehouseRepository, type WarehouseFilter } from '../repositories/warehouse.repository.js';
import type { WarehouseCreateInput, WarehouseUpdateInput } from '../validators/stock.schema.js';

registerUniqueConstraint('warehouses_name_key', 'A warehouse with this name already exists.', 'name');

const AUDITED = ['name', 'code', 'addressLine1', 'addressLine2', 'city', 'stateCode', 'postalCode', 'phone', 'email', 'isPrimary', 'status'] as const;
export const DEFAULT_WAREHOUSE_NAME = 'Primary warehouse';

/**
 * Module 7 — warehouses (stock locations). Once any warehouse exists exactly
 * one active warehouse is primary: documents without a warehouse use it. If
 * none exists when stock first needs one, "Primary warehouse" is created at
 * the organisation's address. Everything that decides the primary takes one
 * transaction-scoped lock, so two requests can never leave two (or none).
 * A warehouse is deactivated only when empty and not primary, and deleted
 * only when nothing ever referred to it.
 */
export class WarehouseService {
  constructor(
    private readonly repo = new WarehouseRepository(),
    private readonly stock = new StockRepository(),
  ) {}

  /** All warehouses (primary first). Creates the primary warehouse if the organisation has none yet. */
  async list(ctx: ServiceContext, f: WarehouseFilter): Promise<Warehouse[]> {
    if ((await this.repo.count(ctx.db, ctx.organisationId)) === 0) {
      await inTransaction(ctx.db, (tx) => this.ensurePrimary({ ...ctx, db: tx }));
    }
    return this.repo.all(ctx.db, ctx.organisationId, f);
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<Warehouse> {
    const w = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!w) throw notFound('Warehouse');
    return w;
  }

  /** The warehouse, which must exist in this organisation and be active (for documents and stock changes). */
  async requireActive(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string, label = 'Warehouse'): Promise<Warehouse> {
    const w = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!w) throw businessRule('warehouse_unknown', `${label}: the warehouse does not exist.`);
    if (w.status !== 'active') throw businessRule('warehouse_inactive', `${label}: warehouse "${w.name}" is inactive.`, { warehouseId: w.id });
    return w;
  }

  /** The active primary warehouse, created from the organisation's address when there is no warehouse at all. */
  async ensurePrimary(ctx: TxContext): Promise<Warehouse> {
    const existing = await this.repo.primary(ctx.db, ctx.organisationId);
    if (existing) return existing;
    await this.repo.lockPrimary(ctx.db, ctx.organisationId);
    const again = await this.repo.primary(ctx.db, ctx.organisationId);
    if (again) return again;
    // Warehouses exist but none is an active primary: cannot normally happen (the rules keep one); promote the first active one.
    const active = await this.repo.all(ctx.db, ctx.organisationId, { status: 'active' });
    const first = active[0];
    if (first) {
      assertVersionedUpdate(await this.repo.update(ctx.db, ctx.organisationId, first.id, first.version, { isPrimary: true }), true, 'Warehouse');
      const promoted = await this.get(ctx, first.id);
      await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'warehouse.made_primary', entityType: 'warehouse', entityId: first.id, metadata: { name: first.name, automatic: true } });
      await this.emit(ctx, StockEvents.warehouseUpdated.eventType, promoted);
      return promoted;
    }
    const s = await settingsService.get(ctx.db, ctx.organisationId);
    const w = await this.repo.create(ctx.db, {
      organisationId: ctx.organisationId,
      name: DEFAULT_WAREHOUSE_NAME,
      nameKey: nameKey(DEFAULT_WAREHOUSE_NAME),
      addressLine1: s.addressLine1,
      addressLine2: s.addressLine2,
      city: s.city,
      stateCode: s.stateCode,
      postalCode: s.postalCode,
      phone: s.phone,
      email: s.email,
      isPrimary: true,
    });
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'warehouse.created', entityType: 'warehouse', entityId: w.id, metadata: { name: w.name, isPrimary: true, automatic: true } });
    await this.emit(ctx, StockEvents.warehouseCreated.eventType, w);
    return w;
  }

  async create(ctx: ServiceContext, input: WarehouseCreateInput): Promise<Warehouse> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      await this.repo.lockPrimary(tx, ctx.organisationId);
      const hasPrimary = (await this.repo.primary(tx, ctx.organisationId)) !== null;
      const w = await this.repo.create(tx, { ...this.fields(input), organisationId: ctx.organisationId, isPrimary: !hasPrimary });
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'warehouse.created', entityType: 'warehouse', entityId: w.id, metadata: { name: w.name, isPrimary: w.isPrimary } });
      await this.emit(txc, StockEvents.warehouseCreated.eventType, w);
      return w;
    });
  }

  async update(ctx: ServiceContext, id: string, input: WarehouseUpdateInput): Promise<Warehouse> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.locked(txc, id);
      const { version, ...changes } = input;
      const merged: WarehouseCreateInput = {
        name: changes.name ?? before.name,
        code: changes.code === undefined ? before.code : changes.code,
        addressLine1: changes.addressLine1 === undefined ? before.addressLine1 : changes.addressLine1,
        addressLine2: changes.addressLine2 === undefined ? before.addressLine2 : changes.addressLine2,
        city: changes.city === undefined ? before.city : changes.city,
        stateCode: changes.stateCode === undefined ? before.stateCode : changes.stateCode,
        postalCode: changes.postalCode === undefined ? before.postalCode : changes.postalCode,
        phone: changes.phone === undefined ? before.phone : changes.phone,
        email: changes.email === undefined ? before.email : changes.email,
      };
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, this.fields(merged)), true, 'Warehouse');
      return this.changed(txc, before, 'warehouse.updated');
    });
  }

  /** Makes an active warehouse the primary one (the previous primary stays active). */
  async makePrimary(ctx: ServiceContext, id: string, version: number): Promise<Warehouse> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      await this.repo.lockPrimary(tx, ctx.organisationId);
      const before = await this.locked(txc, id);
      if (before.status !== 'active') throw businessRule('warehouse_inactive', `Warehouse "${before.name}" is inactive; activate it before making it primary.`);
      if (before.version !== version) assertVersionedUpdate(0, true, 'Warehouse');
      if (before.isPrimary) return before;
      const previous = await this.repo.primary(tx, ctx.organisationId);
      await this.repo.clearPrimary(tx, ctx.organisationId, id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { isPrimary: true }), true, 'Warehouse');
      if (previous) {
        const after = await this.get(txc, previous.id);
        await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'warehouse.updated', entityType: 'warehouse', entityId: previous.id, changes: { isPrimary: { from: true, to: false } } });
        await this.emit(txc, StockEvents.warehouseUpdated.eventType, after);
      }
      return this.changed(txc, before, 'warehouse.made_primary');
    });
  }

  /** Activates, or deactivates a warehouse that is not primary, holds no stock and has no transfer in transit. */
  async setStatus(ctx: ServiceContext, id: string, version: number, status: 'active' | 'inactive'): Promise<Warehouse> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      await this.repo.lockPrimary(tx, ctx.organisationId);
      const before = await this.locked(txc, id);
      if (before.status === status) {
        if (before.version !== version) assertVersionedUpdate(0, true, 'Warehouse');
        return before;
      }
      if (status === 'inactive') {
        if (before.isPrimary) throw businessRule('warehouse_primary', `"${before.name}" is the primary warehouse. Make another warehouse primary before deactivating it.`);
        const stocked = (await this.stock.balances(tx, ctx.organisationId, { warehouseId: id })).filter((b) => !dec(plain(b.quantity ?? ZERO)).isZero());
        if (stocked.length > 0) {
          throw businessRule('warehouse_has_stock', `"${before.name}" still holds stock of ${String(stocked.length)} item(s). Transfer or adjust it to zero first.`, { items: stocked.length });
        }
        if ((await this.inTransit(tx, ctx.organisationId, id)) > 0) {
          throw businessRule('warehouse_in_transit', `Transfer orders to or from "${before.name}" are in transit. Receive or void them first.`);
        }
      }
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status }), true, 'Warehouse');
      return this.changed(txc, before, status === 'active' ? 'warehouse.activated' : 'warehouse.deactivated');
    });
  }

  /** Deletes a warehouse nothing ever referred to (otherwise deactivate it). */
  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      await this.repo.lockPrimary(tx, ctx.organisationId);
      const w = await this.locked(txc, id);
      if (await this.repo.isUsed(tx, ctx.organisationId, id)) throw conflict(`Warehouse "${w.name}" has been used on documents or stock movements; deactivate it instead.`);
      if (w.isPrimary && (await this.repo.count(tx, ctx.organisationId)) > 1) {
        throw businessRule('warehouse_primary', `"${w.name}" is the primary warehouse. Make another warehouse primary before deleting it.`);
      }
      await this.repo.delete(tx, ctx.organisationId, id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'warehouse.deleted', entityType: 'warehouse', entityId: id, metadata: { name: w.name } });
      await this.emit(txc, StockEvents.warehouseDeleted.eventType, w);
    });
  }

  /** Transfer orders in transit from or to the warehouse. */
  private inTransit(db: TxContext['db'], organisationId: number, id: string): Promise<number> {
    return db.transferOrder.count({ where: { organisationId, status: 'in_transit', OR: [{ fromWarehouseId: id }, { toWarehouseId: id }] } });
  }

  private async locked(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<Warehouse> {
    if (!(await this.repo.lock(ctx.db, ctx.organisationId, id))) throw notFound('Warehouse');
    return this.get(ctx, id);
  }

  private fields(input: WarehouseCreateInput) {
    return {
      name: input.name.trim(),
      nameKey: nameKey(input.name),
      code: input.code ?? null,
      addressLine1: input.addressLine1 ?? null,
      addressLine2: input.addressLine2 ?? null,
      city: input.city ?? null,
      stateCode: input.stateCode ?? null,
      postalCode: input.postalCode ?? null,
      phone: input.phone ?? null,
      email: input.email ?? null,
    };
  }

  private async changed(ctx: TxContext, before: Warehouse, action: string): Promise<Warehouse> {
    const after = await this.get(ctx, before.id);
    const changes = diffFields(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, AUDITED);
    if (changes) {
      await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action, entityType: 'warehouse', entityId: before.id, changes });
      await this.emit(ctx, StockEvents.warehouseUpdated.eventType, after);
    }
    return after;
  }

  private async emit(ctx: TxContext, eventType: string, w: Warehouse): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'warehouse',
      aggregateId: w.id,
      idempotencyKey: `${eventType}:${w.id}:v${String(w.version)}`,
      correlationId: ctx.actor.requestId,
      payload: { warehouseId: w.id, name: w.name, isPrimary: w.isPrimary, status: w.status, version: w.version },
    });
  }
}

export const warehouseService = new WarehouseService();
