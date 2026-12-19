import { z } from 'zod';
import { dec } from '@/utils/money';
import type { Item, ItemCreateBody } from '../api';

/** Patterns of the backend's item body (openapi: items POST/PUT). */
const SKU = /^[A-Za-z0-9._/-]{1,50}$/;
const HSN_SAC = /^[0-9]{4}([0-9]{2}){0,2}$/;
const UNIT_RATE = /^(0|[1-9]\d{0,14})(\.\d{1,4})?$/;
const QUANTITY = /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/;

const price = z.string().trim().regex(new RegExp(`^$|${UNIT_RATE.source}`), 'Use a number with up to 4 decimals, e.g. 1250.50');

export const itemFormSchema = z
  .object({
    itemType: z.enum(['goods', 'service']),
    name: z.string().trim().min(1, 'Enter the item name').max(200, 'At most 200 characters'),
    sku: z.string().trim().regex(new RegExp(`^$|${SKU.source}`), 'Letters, digits, ".", "_", "/" and "-" only (at most 50)'),
    unit: z.string().trim().max(20, 'At most 20 characters'),
    hsnSac: z.string().trim().regex(new RegExp(`^$|${HSN_SAC.source}`), 'Use 4, 6 or 8 digits'),
    taxRateId: z.string().nullable(),
    description: z.string().trim().max(2000, 'At most 2000 characters'),
    sellable: z.boolean(),
    sellingPrice: price,
    salesAccountId: z.string().nullable(),
    salesAccountLabel: z.string().optional(),
    purchasable: z.boolean(),
    purchasePrice: price,
    purchaseAccountId: z.string().nullable(),
    purchaseAccountLabel: z.string().optional(),
    reorderLevel: z.string().trim().regex(new RegExp(`^$|${QUANTITY.source}`), 'Use a quantity with up to 6 decimals'),
    trackInventory: z.boolean(),
    inventoryAccountId: z.string().nullable(),
    inventoryAccountLabel: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    // The backend's own rules (item.service validate), shown before saving.
    if (!v.sellable && !v.purchasable) ctx.addIssue({ code: 'custom', path: ['sellable'], message: 'An item must be sellable, purchasable or both' });
    if (v.itemType === 'service' && v.hsnSac && !v.hsnSac.startsWith('99')) ctx.addIssue({ code: 'custom', path: ['hsnSac'], message: 'A SAC code starts with 99' });
    if (v.itemType === 'service' && v.trackInventory) ctx.addIssue({ code: 'custom', path: ['trackInventory'], message: 'Only goods can track inventory' });
  });

export type ItemFormValues = z.infer<typeof itemFormSchema>;

export function emptyItemForm(): ItemFormValues {
  return {
    itemType: 'goods', name: '', sku: '', unit: '', hsnSac: '', taxRateId: null, description: '',
    sellable: true, sellingPrice: '', salesAccountId: null, purchasable: true, purchasePrice: '', purchaseAccountId: null, reorderLevel: '',
    trackInventory: false, inventoryAccountId: null,
  };
}

/** A stored price ("1250.5000") as typed text without needless zeros ("1250.5"). */
const priceText = (v: string | null) => (v === null ? '' : dec(v).toDecimalPlaces(4).toString());

export function itemToForm(i: Item, labels: { sales?: string | undefined; purchase?: string | undefined; inventory?: string | undefined }): ItemFormValues {
  return {
    itemType: i.itemType === 'service' ? 'service' : 'goods',
    name: i.name,
    sku: i.sku ?? '',
    unit: i.unit ?? '',
    hsnSac: i.hsnSac ?? '',
    taxRateId: i.taxRateId,
    description: i.description ?? '',
    sellable: i.sellable,
    sellingPrice: priceText(i.sellingPrice),
    salesAccountId: i.salesAccountId,
    salesAccountLabel: labels.sales,
    purchasable: i.purchasable,
    purchasePrice: priceText(i.purchasePrice),
    purchaseAccountId: i.purchaseAccountId,
    purchaseAccountLabel: labels.purchase,
    reorderLevel: i.reorderLevel === null ? '' : dec(i.reorderLevel).toDecimalPlaces(6).toString(),
    trackInventory: i.trackInventory,
    inventoryAccountId: i.inventoryAccountId,
    inventoryAccountLabel: labels.inventory,
  };
}

const nul = (v: string) => (v.trim() === '' ? null : v.trim());

/**
 * Form → create/update body. Prices and accounts of a side the item does not
 * use are sent as null (the backend clears them anyway). Only goods track
 * inventory; an empty inventory account means Inventory Asset.
 */
export function formToBody(v: ItemFormValues): ItemCreateBody {
  return {
    itemType: v.itemType,
    name: v.name.trim(),
    sku: nul(v.sku),
    unit: nul(v.unit),
    hsnSac: nul(v.hsnSac),
    description: nul(v.description),
    taxRateId: v.taxRateId,
    sellable: v.sellable,
    sellingPrice: v.sellable ? nul(v.sellingPrice) : null,
    salesAccountId: v.sellable ? v.salesAccountId : null,
    purchasable: v.purchasable,
    purchasePrice: v.purchasable ? nul(v.purchasePrice) : null,
    purchaseAccountId: v.purchasable ? v.purchaseAccountId : null,
    reorderLevel: nul(v.reorderLevel),
    trackInventory: v.itemType === 'goods' && v.trackInventory,
    inventoryAccountId: v.itemType === 'goods' && v.trackInventory ? v.inventoryAccountId : null,
  };
}

/** Business rules the backend reports without a field path → the field they concern. */
export const RULE_FIELDS: Record<string, keyof ItemFormValues> = {
  sac_invalid: 'hsnSac',
  item_unusable: 'sellable',
  item_type_locked: 'itemType',
  inventory_tracking_goods_only: 'trackInventory',
  inventory_tracking_after_transactions: 'trackInventory',
  inventory_tracking_in_use: 'trackInventory',
  inventory_purchase_account: 'purchaseAccountId',
  inventory_account_not_allowed: 'inventoryAccountId',
  inventory_account_locked: 'inventoryAccountId',
};
