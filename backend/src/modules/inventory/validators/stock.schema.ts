import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { Email, IsoDate, OptionalText, Phone, Quantity } from '../../../common/validation/fields.js';
import { updateBodyOf } from '../../../common/validation/update-body.js';
import { z } from '../../../openapi/zod.js';

const StateCode = z.string().regex(/^[0-9]{2}$/, 'Use the two-digit GST state code.');
/** Signed quantity with up to 6 decimals (adjustments). */
const SignedQuantity = z.string().regex(/^-?(0|[1-9]\d{0,11})(\.\d{1,6})?$/, 'Use a quantity with up to 6 decimals, as a string (negative to decrease).');
/** Signed amount in rupees with up to 2 decimals (value adjustments). */
const SignedMoney = z.string().regex(/^-?(0|[1-9]\d{0,14})(\.\d{1,2})?$/, 'Use an amount with up to 2 decimals, as a string (negative to decrease).');
/** Cost per unit, up to 6 decimals. */
const UnitCost = z.string().regex(/^(0|[1-9]\d{0,13})(\.\d{1,6})?$/, 'Use a non-negative cost per unit with up to 6 decimals, as a string.');
const DocNumber = (what: string) =>
  z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9/_-]{1,40}$/, `${what} numbers use letters, digits, "/", "_" and "-" (max 40).`)
    .optional()
    .openapi({ description: `Leave empty to take the next number of the ${what.toLowerCase()} series` });

// ---- warehouses ------------------------------------------------------------

const warehouseFields = {
  name: z.string().trim().min(1).max(100),
  code: z.string().trim().max(20).optional().nullable(),
  addressLine1: OptionalText(200),
  addressLine2: OptionalText(200),
  city: OptionalText(100),
  stateCode: StateCode.optional().nullable(),
  postalCode: z.string().trim().regex(/^[0-9]{6}$/, 'Use a six-digit PIN code.').optional().nullable(),
  phone: Phone.optional().nullable(),
  email: Email.optional().nullable(),
};
export const WarehouseCreateBody = z.object(warehouseFields).strict();
export type WarehouseCreateInput = z.output<typeof WarehouseCreateBody>;
export const WarehouseUpdateBody = updateBodyOf(warehouseFields);
export type WarehouseUpdateInput = z.output<typeof WarehouseUpdateBody>;
export const WarehouseStatusBody = z.object({ version: z.number().int().min(1), status: z.enum(['active', 'inactive']) }).strict();
export const WarehouseVersionBody = z.object({ version: z.number().int().min(1) }).strict();
export const WarehouseListQuery = z.object({
  status: z.enum(['active', 'inactive']).optional(),
  search: z.string().trim().max(100).optional(),
});

// ---- opening stock, item stock ---------------------------------------------

export const OpeningStockBody = z
  .object({
    asOfDate: IsoDate.openapi({ description: 'The date the opening quantities were on hand (posted to Inventory Asset / Opening Balance Offset on this date)' }),
    lines: z
      .array(z.object({ warehouseId: z.uuid(), quantity: Quantity, unitCost: UnitCost }).strict())
      .max(100)
      .openapi({ description: 'One line per warehouse; an empty list removes the opening stock' }),
  })
  .strict();
export type OpeningStockInput = z.output<typeof OpeningStockBody>;

export const MovementListQuery = PageQuerySchema.extend({
  warehouseId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
});

// ---- inventory adjustments -------------------------------------------------

const adjustmentLine = z
  .object({
    itemId: z.uuid(),
    quantityAdjusted: SignedQuantity.optional().openapi({ description: 'Quantity mode: change of the quantity on hand (negative to decrease)' }),
    unitCost: UnitCost.optional().nullable().openapi({ description: "Quantity mode, increases: cost per unit (defaults to the item's purchase price)" }),
    valueAdjusted: SignedMoney.optional().openapi({ description: 'Value mode: change of the value of the stock on hand (negative to decrease)' }),
    description: OptionalText(500),
  })
  .strict();

const adjustmentFields = {
  adjustmentNumber: DocNumber('Adjustment'),
  adjustmentDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  mode: z.enum(['quantity', 'value']),
  warehouseId: z.uuid().optional().openapi({ description: 'Defaults to the primary warehouse' }),
  accountId: z.uuid().optional().openapi({ description: 'The account on the other side of the Inventory Asset posting; defaults to Cost of Goods Sold' }),
  reason: z.string().trim().min(1).max(200),
  reference: OptionalText(100),
  description: OptionalText(2000),
  lines: z.array(adjustmentLine).min(1).max(200),
};
export const AdjustmentCreateBody = z.object(adjustmentFields).strict();
export type AdjustmentCreateInput = z.output<typeof AdjustmentCreateBody>;
export const AdjustmentUpdateBody = updateBodyOf(adjustmentFields);
export type AdjustmentUpdateInput = z.output<typeof AdjustmentUpdateBody>;
export const AdjustmentListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'adjusted', 'void']).optional(),
  mode: z.enum(['quantity', 'value']).optional(),
  warehouseId: z.uuid().optional(),
  itemId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional(),
});
export const StockVersionBody = z.object({ version: z.number().int().min(1) }).strict();
export const StockVoidBody = z.object({ version: z.number().int().min(1), reason: z.string().trim().min(3).max(500) }).strict();

// ---- transfer orders -------------------------------------------------------

const transferFields = {
  transferNumber: DocNumber('Transfer order'),
  transferDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  fromWarehouseId: z.uuid(),
  toWarehouseId: z.uuid(),
  reason: OptionalText(500),
  lines: z
    .array(z.object({ itemId: z.uuid(), quantity: Quantity, description: OptionalText(500) }).strict())
    .min(1)
    .max(200),
};
export const TransferCreateBody = z.object(transferFields).strict();
export type TransferCreateInput = z.output<typeof TransferCreateBody>;
export const TransferUpdateBody = updateBodyOf(transferFields);
export type TransferUpdateInput = z.output<typeof TransferUpdateBody>;
export const TransferListQuery = PageQuerySchema.extend({
  status: z.enum(['draft', 'in_transit', 'transferred', 'void']).optional(),
  warehouseId: z.uuid().optional().openapi({ description: 'Transfers from or to this warehouse' }),
  itemId: z.uuid().optional(),
  from: IsoDate.optional(),
  to: IsoDate.optional(),
  search: z.string().trim().max(50).optional(),
});
export const TransferReceiveBody = z
  .object({ version: z.number().int().min(1), receivedDate: IsoDate.optional().openapi({ description: 'Defaults to today (India time); not before the transfer date' }) })
  .strict();

// ---- reports ---------------------------------------------------------------

export const InventorySummaryQuery = z.object({
  warehouseId: z.uuid().optional(),
  search: z.string().trim().max(100).optional(),
  lowStock: z.enum(['true']).optional().openapi({ description: 'Only items at or below their reorder level' }),
  includeInactive: z.enum(['true']).optional(),
});
export const ValuationQuery = z.object({
  asOf: IsoDate.optional().openapi({ description: 'Defaults to today (India time)' }),
  warehouseId: z.uuid().optional(),
});
export const MovementSummaryQuery = z.object({
  from: IsoDate,
  to: IsoDate,
  warehouseId: z.uuid().optional(),
});
