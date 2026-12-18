import { sum, toAmountString } from '../../../common/money/money.js';
import { fromDbDate, fromDbDateOrNull, money, plain, plainOrNull } from '../../../common/utils/db-values.js';
import type { Warehouse } from '../../../generated/tenant/client.js';
import { z } from '../../../openapi/zod.js';
import type { AdjustmentFull, AdjustmentRow } from '../repositories/adjustment.repository.js';
import type { MovementRow } from '../repositories/stock.repository.js';
import type { TransferOrderFull, TransferOrderRow } from '../repositories/transfer-order.repository.js';

const iso = (d: Date | null) => d?.toISOString() ?? null;
const Ref = z.object({ id: z.string(), name: z.string() });
const ItemRef = z.object({ id: z.string(), name: z.string(), sku: z.string().nullable(), unit: z.string().nullable() });
const MovementSource = z.enum(['opening', 'bill', 'invoice', 'credit_note', 'vendor_credit', 'adjustment', 'transfer_out', 'transfer_in']);

// ---- warehouses ------------------------------------------------------------

export const WarehouseDto = z
  .object({
    id: z.string(),
    name: z.string(),
    code: z.string().nullable(),
    addressLine1: z.string().nullable(),
    addressLine2: z.string().nullable(),
    city: z.string().nullable(),
    stateCode: z.string().nullable(),
    postalCode: z.string().nullable(),
    phone: z.string().nullable(),
    email: z.string().nullable(),
    isPrimary: z.boolean().openapi({ description: 'Documents without a warehouse use the primary warehouse' }),
    status: z.enum(['active', 'inactive']),
    version: z.number(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi('Warehouse');

export function toWarehouseDto(w: Warehouse): z.output<typeof WarehouseDto> {
  return {
    id: w.id,
    name: w.name,
    code: w.code,
    addressLine1: w.addressLine1,
    addressLine2: w.addressLine2,
    city: w.city,
    stateCode: w.stateCode,
    postalCode: w.postalCode,
    phone: w.phone,
    email: w.email,
    isPrimary: w.isPrimary,
    status: w.status,
    version: w.version,
    createdAt: w.createdAt.toISOString(),
    updatedAt: w.updatedAt.toISOString(),
  };
}

// ---- item stock and movements ----------------------------------------------

export const ItemStockDto = z
  .object({
    itemId: z.string(),
    itemName: z.string(),
    unit: z.string().nullable(),
    trackInventory: z.boolean(),
    reorderLevel: z.string().nullable(),
    warehouses: z.array(
      z.object({
        warehouseId: z.string(),
        warehouseName: z.string(),
        isPrimary: z.boolean(),
        status: z.string(),
        quantity: z.string(),
        value: z.string().openapi({ description: "The item's FIFO value shared across warehouses by quantity" }),
      }),
    ),
    inTransit: z.string().openapi({ description: 'Quantity that left a warehouse on a transfer order and has not arrived yet' }),
    inTransitValue: z.string(),
    stockOnHand: z.string().openapi({ description: 'Quantity in all warehouses (excludes stock in transit)' }),
    totalQuantity: z.string().openapi({ description: 'Stock on hand plus stock in transit' }),
    totalValue: z.string().openapi({ description: 'FIFO value of the total quantity (equals its share of the Inventory Asset account)' }),
    averageCost: z.string().nullable(),
    lowStock: z.boolean().openapi({ description: 'Stock on hand is at or below the reorder level' }),
    opening: z
      .object({
        asOfDate: z.string(),
        lines: z.array(z.object({ warehouseId: z.string(), warehouseName: z.string(), quantity: z.string(), unitCost: z.string(), value: z.string() })),
      })
      .nullable(),
  })
  .openapi('ItemStock');

export const StockMovementDto = z
  .object({
    id: z.string(),
    date: z.string(),
    warehouse: Ref,
    sourceType: MovementSource,
    sourceId: z.string().openapi({ description: 'The document, adjustment or transfer order (the item itself for opening stock)' }),
    sourceNumber: z.string().nullable(),
    quantity: z.string().openapi({ description: 'Signed: positive in, negative out, zero for a value adjustment' }),
    unitCost: z.string().nullable(),
    value: z.string().openapi({ description: 'Signed FIFO value (zero for transfers)' }),
    createdAt: z.string(),
  })
  .openapi('StockMovement');

export function toStockMovementDto(m: MovementRow & { warehouse: { id: string; name: string } }): z.output<typeof StockMovementDto> {
  return {
    id: m.id,
    date: fromDbDate(m.movementDate),
    warehouse: m.warehouse,
    sourceType: m.sourceType,
    sourceId: m.sourceId,
    sourceNumber: m.sourceNumber,
    quantity: plain(m.quantity),
    unitCost: plainOrNull(m.unitCost),
    value: money(m.value),
    createdAt: m.createdAt.toISOString(),
  };
}

// ---- inventory adjustments -------------------------------------------------

export const AdjustmentSummaryDto = z
  .object({
    id: z.string(),
    adjustmentNumber: z.string(),
    adjustmentDate: z.string(),
    mode: z.enum(['quantity', 'value']),
    warehouse: Ref,
    account: z.object({ id: z.string(), name: z.string(), code: z.string().nullable() }),
    reason: z.string(),
    reference: z.string().nullable(),
    status: z.enum(['draft', 'adjusted', 'void']),
    lineCount: z.number(),
    version: z.number(),
  })
  .openapi('InventoryAdjustmentSummary');

export const AdjustmentDto = AdjustmentSummaryDto.extend({
  description: z.string().nullable(),
  adjustedAt: z.string().nullable(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  createdAt: z.string(),
  totalValue: z.string().nullable().openapi({ description: 'Value posted (signed; adjusted adjustments only)' }),
  lines: z.array(
    z.object({
      id: z.string(),
      lineNumber: z.number(),
      item: ItemRef,
      quantityAdjusted: z.string(),
      unitCost: z.string().nullable(),
      valueAdjusted: z.string(),
      description: z.string().nullable(),
      value: z.string().nullable().openapi({ description: 'Value posted for the line (signed; adjusted adjustments only)' }),
    }),
  ),
}).openapi('InventoryAdjustment');

export function toAdjustmentSummaryDto(a: AdjustmentRow | AdjustmentFull): z.output<typeof AdjustmentSummaryDto> {
  return {
    id: a.id,
    adjustmentNumber: a.adjustmentNumber,
    adjustmentDate: fromDbDate(a.adjustmentDate),
    mode: a.mode,
    warehouse: a.warehouse,
    account: a.account,
    reason: a.reason,
    reference: a.reference,
    status: a.status,
    lineCount: '_count' in a ? a._count.lines : a.lines.length,
    version: a.version,
  };
}

export function toAdjustmentDto(a: AdjustmentFull, posted: Map<string, string>): z.output<typeof AdjustmentDto> {
  const values = a.lines.map((l) => posted.get(l.id) ?? null);
  return {
    ...toAdjustmentSummaryDto(a),
    description: a.description,
    adjustedAt: iso(a.adjustedAt),
    voidedAt: iso(a.voidedAt),
    voidReason: a.voidReason,
    createdAt: a.createdAt.toISOString(),
    totalValue: a.status === 'adjusted' ? sumMoney(values) : null,
    lines: a.lines.map((l, i) => ({
      id: l.id,
      lineNumber: l.lineNumber,
      item: l.item,
      quantityAdjusted: plain(l.quantityAdjusted),
      unitCost: plainOrNull(l.unitCost),
      valueAdjusted: money(l.valueAdjusted),
      description: l.description,
      value: a.status === 'adjusted' ? (values[i] ?? '0.00') : null,
    })),
  };
}

function sumMoney(values: readonly (string | null)[]): string {
  return toAmountString(sum(values.filter((v): v is string => v !== null)));
}

// ---- transfer orders -------------------------------------------------------

export const TransferOrderSummaryDto = z
  .object({
    id: z.string(),
    transferNumber: z.string(),
    transferDate: z.string(),
    receivedDate: z.string().nullable(),
    fromWarehouse: Ref,
    toWarehouse: Ref,
    reason: z.string().nullable(),
    status: z.enum(['draft', 'in_transit', 'transferred', 'void']),
    lineCount: z.number(),
    version: z.number(),
  })
  .openapi('TransferOrderSummary');

export const TransferOrderDto = TransferOrderSummaryDto.extend({
  initiatedAt: z.string().nullable(),
  receivedAt: z.string().nullable(),
  voidedAt: z.string().nullable(),
  voidReason: z.string().nullable(),
  createdAt: z.string(),
  lines: z.array(z.object({ id: z.string(), lineNumber: z.number(), item: ItemRef, quantity: z.string(), description: z.string().nullable() })),
}).openapi('TransferOrder');

export function toTransferOrderSummaryDto(t: TransferOrderRow | TransferOrderFull): z.output<typeof TransferOrderSummaryDto> {
  return {
    id: t.id,
    transferNumber: t.transferNumber,
    transferDate: fromDbDate(t.transferDate),
    receivedDate: fromDbDateOrNull(t.receivedDate),
    fromWarehouse: t.fromWarehouse,
    toWarehouse: t.toWarehouse,
    reason: t.reason,
    status: t.status,
    lineCount: '_count' in t ? t._count.lines : t.lines.length,
    version: t.version,
  };
}

export function toTransferOrderDto(t: TransferOrderFull): z.output<typeof TransferOrderDto> {
  return {
    ...toTransferOrderSummaryDto(t),
    initiatedAt: iso(t.initiatedAt),
    receivedAt: iso(t.receivedAt),
    voidedAt: iso(t.voidedAt),
    voidReason: t.voidReason,
    createdAt: t.createdAt.toISOString(),
    lines: t.lines.map((l) => ({ id: l.id, lineNumber: l.lineNumber, item: l.item, quantity: plain(l.quantity), description: l.description })),
  };
}

// ---- reports ---------------------------------------------------------------

export const InventorySummaryDto = z
  .object({
    warehouses: z.array(z.object({ id: z.string(), name: z.string(), isPrimary: z.boolean(), status: z.string() })),
    rows: z.array(
      z.object({
        itemId: z.string(),
        name: z.string(),
        sku: z.string().nullable(),
        unit: z.string().nullable(),
        status: z.string(),
        reorderLevel: z.string().nullable(),
        byWarehouse: z.array(z.object({ warehouseId: z.string(), quantity: z.string() })),
        stockOnHand: z.string(),
        inTransit: z.string(),
        lowStock: z.boolean(),
      }),
    ),
    totals: z.object({ items: z.number(), lowStock: z.number() }),
  })
  .openapi('InventorySummary');

export const InventoryValuationDto = z
  .object({
    asOf: z.string(),
    warehouseId: z.string().nullable(),
    rows: z.array(z.object({ itemId: z.string(), name: z.string(), sku: z.string().nullable(), unit: z.string().nullable(), quantity: z.string(), value: z.string(), averageCost: z.string().nullable() })),
    totalValue: z.string(),
    ledger: z
      .object({
        accounts: z.array(z.object({ id: z.string(), name: z.string(), balance: z.string() })),
        balance: z.string(),
        difference: z.string().openapi({ description: 'Ledger balance minus stock value; non-zero means something else was posted to an inventory account' }),
        matches: z.boolean(),
      })
      .nullable()
      .openapi({ description: 'Inventory Asset ledger balance at the date (all warehouses only)' }),
  })
  .openapi('InventoryValuation');

export const StockMovementSummaryDto = z
  .object({
    from: z.string(),
    to: z.string(),
    openingDate: z.string(),
    warehouseId: z.string().nullable(),
    rows: z.array(
      z.object({
        itemId: z.string(),
        name: z.string(),
        sku: z.string().nullable(),
        unit: z.string().nullable(),
        openingQuantity: z.string(),
        openingValue: z.string().nullable(),
        inQuantity: z.string(),
        inValue: z.string().nullable(),
        outQuantity: z.string(),
        outValue: z.string().nullable(),
        closingQuantity: z.string(),
        closingValue: z.string().nullable(),
      }),
    ),
    totals: z.object({ openingValue: z.string(), inValue: z.string(), outValue: z.string(), closingValue: z.string() }).nullable(),
  })
  .openapi('StockMovementSummary');
