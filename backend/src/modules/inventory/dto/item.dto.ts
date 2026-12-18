import { plainOrNull } from '../../../common/utils/db-values.js';
import type { Item } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';

export const ItemDto = z
  .object({
    id: z.string(), itemType: z.string(), name: z.string(), sku: z.string().nullable(), unit: z.string().nullable(), hsnSac: z.string().nullable(),
    description: z.string().nullable(), sellable: z.boolean(), sellingPrice: z.string().nullable(), salesAccountId: z.string().nullable(),
    purchasable: z.boolean(), purchasePrice: z.string().nullable(), purchaseAccountId: z.string().nullable(), taxRateId: z.string().nullable(),
    trackInventory: z.boolean(), reorderLevel: z.string().nullable(), status: z.string(), version: z.number(), createdAt: z.string(), updatedAt: z.string(),
    inventoryAccountId: z.string().nullable().openapi({ description: 'Tracked items: the account holding the value of its stock' }),
    stockOnHand: z.string().nullable().openapi({ description: 'Tracked items: quantity in all warehouses (excludes stock in transit); null when the item does not track inventory' }),
  })
  .openapi('Item');

export function toItemDto(i: Item, stockOnHand: string | null = null): z.output<typeof ItemDto> {
  return {
    id: i.id, itemType: i.itemType, name: i.name, sku: i.sku, unit: i.unit, hsnSac: i.hsnSac, description: i.description,
    sellable: i.sellable, sellingPrice: plainOrNull(i.sellingPrice), salesAccountId: i.salesAccountId,
    purchasable: i.purchasable, purchasePrice: plainOrNull(i.purchasePrice), purchaseAccountId: i.purchaseAccountId, taxRateId: i.taxRateId,
    trackInventory: i.trackInventory, reorderLevel: plainOrNull(i.reorderLevel), status: i.status, version: i.version,
    createdAt: i.createdAt.toISOString(), updatedAt: i.updatedAt.toISOString(),
    inventoryAccountId: i.inventoryAccountId, stockOnHand: i.trackInventory ? (stockOnHand ?? '0') : null,
  };
}
