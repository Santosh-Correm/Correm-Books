import { businessRule, conflict, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { nameKey, plainOrNull } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import { emitEvent } from '../../../events/outbox/outbox.repository.js';
import type { Item } from '../../../generated/tenant/client.js';
import { accountService } from '../../accounting/index.js';
import { taxRateService } from '../../gst/index.js';
import { auditService, diffFields } from '../../security/index.js';
import { ItemEvents } from '../events/item.events.js';
import { ItemRepository, type ItemFilter } from '../repositories/item.repository.js';
import type { ItemCreateInput, ItemUpdateInput } from '../validators/item.schema.js';
import { recordLifecycle } from '../../shared/record-lifecycle.js';

registerUniqueConstraint('items_name_key', 'An item with this name already exists.', 'name');
registerUniqueConstraint('items_sku_key', 'An item with this SKU already exists.', 'sku');

const AUDITED = ['itemType', 'name', 'sku', 'unit', 'hsnSac', 'description', 'sellable', 'sellingPrice', 'salesAccountId', 'purchasable', 'purchasePrice', 'purchaseAccountId', 'taxRateId', 'trackInventory', 'inventoryAccountId', 'reorderLevel', 'status'] as const;

/**
 * Module 7 — item master (goods and services). Goods may track inventory:
 * their stock is kept per warehouse by the stock ledger (stock.service) and
 * valued FIFO in an asset account (default Inventory Asset). Like Zoho Books,
 * tracking cannot be switched on once the item is on an approved document,
 * nor off once it has stock movements.
 */
export class ItemService {
  constructor(private readonly repo = new ItemRepository()) {}

  async create(ctx: ServiceContext, input: ItemCreateInput): Promise<Item> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const data = await this.validate(txc, input, null);
      const item = await this.repo.create(tx, { ...data, organisationId: ctx.organisationId, name: input.name.trim(), nameKey: nameKey(input.name) });
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'item.created', entityType: 'item', entityId: item.id, metadata: { name: item.name, itemType: item.itemType } });
      await this.emit(txc, ItemEvents.created.eventType, item);
      return item;
    });
  }

  async update(ctx: ServiceContext, id: string, input: ItemUpdateInput): Promise<Item> {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.get(txc, id);
      const { version, ...changes } = input;
      if (changes.itemType && changes.itemType !== before.itemType && (await this.repo.isUsed(tx, ctx.organisationId, id))) {
        throw businessRule('item_type_locked', 'The type of an item used on documents cannot change.');
      }
      const merged: ItemCreateInput = {
        itemType: before.itemType,
        name: before.name,
        sku: before.sku,
        unit: before.unit,
        hsnSac: before.hsnSac,
        description: before.description,
        sellable: before.sellable,
        sellingPrice: plainOrNull(before.sellingPrice),
        salesAccountId: before.salesAccountId,
        purchasable: before.purchasable,
        purchasePrice: plainOrNull(before.purchasePrice),
        purchaseAccountId: before.purchaseAccountId,
        taxRateId: before.taxRateId,
        trackInventory: before.trackInventory,
        inventoryAccountId: before.inventoryAccountId,
        reorderLevel: plainOrNull(before.reorderLevel),
        ...Object.fromEntries(Object.entries(changes as Record<string, unknown>).filter(([, v]) => v !== undefined)),
      };
      const data = await this.validate(txc, merged, before);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { ...data, name: merged.name.trim(), nameKey: nameKey(merged.name) }), true, 'Item');
      const after = await this.get(txc, id);
      const diff = diffFields(this.view(before), this.view(after), AUDITED);
      if (diff) {
        await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'item.updated', entityType: 'item', entityId: id, changes: diff });
        await this.emit(txc, ItemEvents.updated.eventType, after);
      }
      return after;
    });
  }

  async setStatus(ctx: ServiceContext, id: string, version: number, status: 'active' | 'inactive'): Promise<Item> {
    return inTransaction(ctx.db, async (tx) => {
      const before = await this.get({ ...ctx, db: tx }, id);
      assertVersionedUpdate(await this.repo.update(tx, ctx.organisationId, id, version, { status }), true, 'Item');
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: `item.${status === 'active' ? 'activated' : 'deactivated'}`, entityType: 'item', entityId: id, changes: { status: { from: before.status, to: status } } });
      const after = await this.get({ ...ctx, db: tx }, id);
      await this.emit({ ...ctx, db: tx }, ItemEvents.updated.eventType, after);
      return after;
    });
  }

  async delete(ctx: ServiceContext, id: string): Promise<void> {
    await inTransaction(ctx.db, async (tx) => {
      const item = await this.get({ ...ctx, db: tx }, id);
      if (await this.repo.isUsed(tx, ctx.organisationId, id)) throw conflict('This item is used on documents; deactivate it instead.');
      await this.repo.delete(tx, ctx.organisationId, id);
      await recordLifecycle.deleted({ ...ctx, db: tx }, 'item', id);
      await auditService.record(tx, ctx.organisationId, ctx.actor, { action: 'item.deleted', entityType: 'item', entityId: id, metadata: { name: item.name } });
    });
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string): Promise<Item> {
    const item = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!item) throw notFound('Item');
    return item;
  }

  /** Items referenced by a document: all must exist and be active, sellable or purchasable as needed. */
  async resolveForDocument(ctx: Pick<TxContext, 'db' | 'organisationId'>, ids: string[], use: 'sale' | 'purchase'): Promise<Map<string, Item>> {
    const unique = [...new Set(ids)];
    const items = await this.repo.findMany(ctx.db, ctx.organisationId, unique);
    const map = new Map(items.map((i) => [i.id, i]));
    for (const id of unique) {
      const item = map.get(id);
      if (!item) throw businessRule('item_unknown', 'An item on this document does not exist.');
      if (item.status !== 'active') throw businessRule('item_inactive', `Item "${item.name}" is inactive.`);
      if (use === 'sale' && !item.sellable) throw businessRule('item_not_sellable', `Item "${item.name}" is not set up for sale.`);
      if (use === 'purchase' && !item.purchasable) throw businessRule('item_not_purchasable', `Item "${item.name}" is not set up for purchase.`);
    }
    return map;
  }

  list(ctx: ServiceContext, f: ItemFilter, sort: { field: 'name' | 'createdAt'; direction: 'asc' | 'desc' }, page: PageQuery) {
    return this.repo.list(ctx.db, ctx.organisationId, f, sort, offsetOf(page), page.pageSize);
  }

  /** Cross-field validation and defaults (accounts by item type; inventory tracking rules). */
  private async validate(ctx: TxContext, input: ItemCreateInput, existing: Item | null) {
    const trackInventory = input.trackInventory ?? false;
    if (trackInventory && input.itemType !== 'goods') throw businessRule('inventory_tracking_goods_only', 'Only goods can track inventory; services have no stock.');
    if (existing && trackInventory !== existing.trackInventory) {
      if (trackInventory && (await this.repo.onPostedDocuments(ctx.db, ctx.organisationId, existing.id))) {
        throw businessRule(
          'inventory_tracking_after_transactions',
          `"${existing.name}" is already on approved invoices, bills, credit notes or vendor credits, so inventory tracking cannot be turned on for it. Create a new item that tracks inventory instead.`,
        );
      }
      if (!trackInventory && (await this.repo.hasStockMovements(ctx.db, ctx.organisationId, existing.id))) {
        throw businessRule('inventory_tracking_in_use', `"${existing.name}" has stock movements, so inventory tracking cannot be turned off.`);
      }
    }
    const sellable = input.sellable ?? true;
    const purchasable = input.purchasable ?? true;
    if (!sellable && !purchasable) throw businessRule('item_unusable', 'An item must be sellable, purchasable or both.');
    if (input.hsnSac && input.itemType === 'service' && !input.hsnSac.startsWith('99')) throw businessRule('sac_invalid', 'A service takes a SAC code, which starts with 99.');
    let salesAccountId = input.salesAccountId ?? null;
    let purchaseAccountId = input.purchaseAccountId ?? null;
    if (sellable) {
      salesAccountId ??= (await accountService.bySystemKey(ctx.db, ctx.organisationId, 'sales')).id;
      await accountService.requireUsable(ctx.db, ctx.organisationId, salesAccountId, 'income', 'Sales account');
    }
    if (purchasable) {
      purchaseAccountId ??= (await accountService.bySystemKey(ctx.db, ctx.organisationId, input.itemType === 'goods' ? 'cost_of_goods_sold' : 'general_expense')).id;
      const purchaseAccount = await accountService.requireUsable(ctx.db, ctx.organisationId, purchaseAccountId, 'expense_or_asset', 'Purchase account');
      if (trackInventory && purchaseAccount.type !== 'expense') {
        throw businessRule('inventory_purchase_account', `Purchase account: an item that tracks inventory books its cost of goods sold there, so choose an expense or cost of goods sold account (not "${purchaseAccount.name}").`);
      }
    }
    let inventoryAccountId: string | null = null;
    if (trackInventory) {
      inventoryAccountId = input.inventoryAccountId ?? (await accountService.bySystemKey(ctx.db, ctx.organisationId, 'inventory_asset')).id;
      const a = await accountService.get(ctx.db, ctx.organisationId, inventoryAccountId).catch(() => null);
      if (!a) throw businessRule('account_unknown', 'Inventory account: the account does not exist.');
      if (!a.isActive) throw businessRule('account_inactive', `Inventory account: account "${a.name}" is inactive.`);
      const stockKind = a.subtype === 'stock' || (a.subtype === 'other_current_asset' && a.systemKey === null);
      if (!stockKind) throw businessRule('inventory_account_not_allowed', `Inventory account: "${a.name}" cannot hold stock. Choose a stock or other current asset account (default Inventory Asset).`);
      if (existing?.trackInventory && existing.inventoryAccountId !== inventoryAccountId && (await this.repo.hasStockMovements(ctx.db, ctx.organisationId, existing.id))) {
        throw businessRule('inventory_account_locked', `"${existing.name}" has stock movements posted to its inventory account, which therefore cannot change.`);
      }
    }
    if (input.taxRateId) await taxRateService.resolveForDocument(ctx.db, ctx.organisationId, [input.taxRateId]);
    return {
      itemType: input.itemType,
      sku: input.sku ?? null,
      unit: input.unit ?? null,
      hsnSac: input.hsnSac ?? null,
      description: input.description ?? null,
      sellable,
      sellingPrice: sellable ? (input.sellingPrice ?? null) : null,
      salesAccountId: sellable ? salesAccountId : null,
      purchasable,
      purchasePrice: purchasable ? (input.purchasePrice ?? null) : null,
      purchaseAccountId: purchasable ? purchaseAccountId : null,
      taxRateId: input.taxRateId ?? null,
      trackInventory,
      inventoryAccountId,
      reorderLevel: input.reorderLevel ?? null,
    };
  }

  private view(i: Item): Record<string, unknown> {
    return { ...i, sellingPrice: plainOrNull(i.sellingPrice), purchasePrice: plainOrNull(i.purchasePrice), reorderLevel: plainOrNull(i.reorderLevel) };
  }

  private async emit(ctx: TxContext, eventType: string, item: Item): Promise<void> {
    await emitEvent(ctx.db, ctx.organisationId, {
      eventType,
      aggregateType: 'item',
      aggregateId: item.id,
      idempotencyKey: `${eventType}:${item.id}:v${String(item.version)}`,
      correlationId: ctx.actor.requestId,
      payload: { itemId: item.id, name: item.name, version: item.version },
    });
  }
}

export const itemService = new ItemService();
