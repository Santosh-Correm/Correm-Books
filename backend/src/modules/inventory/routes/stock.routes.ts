import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action, Resource } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { StockController } from '../controllers/stock.controller.js';
import {
  AdjustmentDto,
  AdjustmentSummaryDto,
  InventorySummaryDto,
  InventoryValuationDto,
  ItemStockDto,
  StockMovementDto,
  StockMovementSummaryDto,
  TransferOrderDto,
  TransferOrderSummaryDto,
  WarehouseDto,
} from '../dto/stock.dto.js';
import {
  AdjustmentCreateBody,
  AdjustmentListQuery,
  AdjustmentUpdateBody,
  InventorySummaryQuery,
  MovementListQuery,
  MovementSummaryQuery,
  OpeningStockBody,
  StockVersionBody,
  StockVoidBody,
  TransferCreateBody,
  TransferListQuery,
  TransferReceiveBody,
  TransferUpdateBody,
  ValuationQuery,
  WarehouseCreateBody,
  WarehouseListQuery,
  WarehouseStatusBody,
  WarehouseUpdateBody,
  WarehouseVersionBody,
} from '../validators/stock.schema.js';

const tags = ['Stock'];

/**
 * Module 7 stock routes (mounted under /api/v1): warehouses, item stock and
 * opening stock, inventory adjustments, transfer orders and inventory reports.
 * Everything that posts to the ledger (opening stock, adjust, void an
 * adjustment) needs items:approve; transfers post nothing and need items:edit.
 * Reports with money need reports:view; the quantity-only summary items:view.
 */
export function registerStockRoutes(api: ApiRouter, c: StockController, events: SecurityEventService): void {
  const can = (action: Action, resource: Resource = 'items') => [requirePermission(events, resource, action)];

  // ---- warehouses ----
  api.endpoint({
    method: 'get', path: '/warehouses', summary: 'Warehouses (primary first); creates the primary warehouse when the organisation has none', tags, auth: 'session',
    query: WarehouseListQuery, middleware: can('view'),
    success: { status: 200, description: 'Warehouses', schema: z.array(WarehouseDto) },
    errors: [400, 401, 403], handler: (req, { query }) => c.listWarehouses(req, query),
  });
  api.endpoint({
    method: 'get', path: '/warehouses/:id', summary: 'One warehouse', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Warehouse', schema: WarehouseDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getWarehouse(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/warehouses', summary: 'Create a warehouse (the first one becomes primary)', tags, auth: 'session',
    body: WarehouseCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Created', schema: WarehouseDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createWarehouse(req, body),
  });
  api.endpoint({
    method: 'put', path: '/warehouses/:id', summary: 'Update a warehouse', tags, auth: 'session',
    params: IdParam, body: WarehouseUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: WarehouseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateWarehouse(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/warehouses/:id/primary', summary: 'Make an active warehouse the primary one', tags, auth: 'session',
    params: IdParam, body: WarehouseVersionBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: WarehouseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.makePrimary(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/warehouses/:id/status', summary: 'Activate, or deactivate an empty warehouse that is not primary', tags, auth: 'session',
    params: IdParam, body: WarehouseStatusBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: WarehouseDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.setWarehouseStatus(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/warehouses/:id', summary: 'Delete a warehouse that was never used', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409, 422], handler: (req, { params }) => c.deleteWarehouse(req, params.id),
  });

  // ---- item stock ----
  api.endpoint({
    method: 'get', path: '/items/:id/stock', summary: 'Stock of an item: quantity per warehouse, in transit, FIFO value, opening stock', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Item stock', schema: ItemStockDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.itemStock(req, params.id),
  });
  api.endpoint({
    method: 'get', path: '/items/:id/stock-movements', summary: 'Stock movement history of an item (newest first) with source documents', tags, auth: 'session',
    params: IdParam, query: MovementListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of movements', schema: z.array(StockMovementDto), meta: PageMetaSchema },
    errors: [400, 401, 403, 404], handler: (req, { params, query }) => c.itemMovements(req, params.id, query),
  });
  api.endpoint({
    method: 'put', path: '/items/:id/opening-stock', summary: "Set or replace a tracked item's opening stock (posted: Dr Inventory Asset / Cr Opening Balance Offset)", tags, auth: 'session',
    description: 'Replaces all opening-stock lines of the item. Later sales are revalued (FIFO) when the cost of the opening stock changes. An empty list removes the opening stock (refused if that stock was already used).',
    params: IdParam, body: OpeningStockBody, middleware: can('approve'),
    success: { status: 200, description: 'Item stock after the change', schema: ItemStockDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.setOpeningStock(req, params.id, body),
  });

  // ---- inventory adjustments ----
  api.endpoint({
    method: 'get', path: '/inventory-adjustments', summary: 'Inventory adjustments: filter by status, mode, warehouse, item, dates; search; paginate', tags, auth: 'session',
    query: AdjustmentListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of adjustments', schema: z.array(AdjustmentSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listAdjustments(req, query),
  });
  api.endpoint({
    method: 'get', path: '/inventory-adjustments/:id', summary: 'One inventory adjustment with its lines and posted values', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Adjustment', schema: AdjustmentDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getAdjustment(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/inventory-adjustments', summary: 'Create a draft inventory adjustment (quantity or value)', tags, auth: 'session',
    body: AdjustmentCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft adjustment', schema: AdjustmentDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createAdjustment(req, body),
  });
  api.endpoint({
    method: 'put', path: '/inventory-adjustments/:id', summary: 'Edit a draft inventory adjustment', tags, auth: 'session',
    params: IdParam, body: AdjustmentUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Adjustment', schema: AdjustmentDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateAdjustment(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/inventory-adjustments/:id', summary: 'Delete a draft inventory adjustment', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteAdjustment(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/inventory-adjustments/:id/adjust', summary: 'Change the stock and post the adjustment (draft → adjusted)', tags, auth: 'session',
    description: 'Refused with insufficient_stock when a warehouse would go below zero on any date, stock_not_on_hand / stock_value_below_zero for value changes, period_locked or stock_revaluation_locked for locked dates.',
    params: IdParam, body: StockVersionBody, middleware: can('approve'),
    success: { status: 200, description: 'Adjusted', schema: AdjustmentDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.adjust(req, params.id, body.version),
  });
  api.endpoint({
    method: 'post', path: '/inventory-adjustments/:id/void', summary: 'Void an adjusted adjustment (stock change removed, posting reversed)', tags, auth: 'session',
    params: IdParam, body: StockVoidBody, middleware: can('approve'),
    success: { status: 200, description: 'Voided', schema: AdjustmentDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidAdjustment(req, params.id, body),
  });

  // ---- transfer orders ----
  api.endpoint({
    method: 'get', path: '/transfer-orders', summary: 'Transfer orders: filter by status, warehouse (from or to), item, dates; search; paginate', tags, auth: 'session',
    query: TransferListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of transfer orders', schema: z.array(TransferOrderSummaryDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.listTransfers(req, query),
  });
  api.endpoint({
    method: 'get', path: '/transfer-orders/:id', summary: 'One transfer order with its lines', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Transfer order', schema: TransferOrderDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.getTransfer(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/transfer-orders', summary: 'Create a draft transfer order between two warehouses', tags, auth: 'session',
    body: TransferCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Draft transfer order', schema: TransferOrderDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.createTransfer(req, body),
  });
  api.endpoint({
    method: 'put', path: '/transfer-orders/:id', summary: 'Edit a draft transfer order', tags, auth: 'session',
    params: IdParam, body: TransferUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Transfer order', schema: TransferOrderDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.updateTransfer(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/transfer-orders/:id', summary: 'Delete a draft transfer order', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.deleteTransfer(req, params.id),
  });
  for (const [step, summary] of [
    ['initiate', 'Send the stock: it leaves the source warehouse on the transfer date (draft → in transit)'],
    ['transfer', 'Send and receive at once, both on the transfer date (draft → transferred)'],
  ] as const) {
    api.endpoint({
      method: 'post', path: `/transfer-orders/:id/${step}`, summary, tags, auth: 'session',
      params: IdParam, body: StockVersionBody, middleware: can('edit'),
      success: { status: 200, description: 'Transfer order', schema: TransferOrderDto },
      errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.transferStep(req, params.id, step, body.version),
    });
  }
  api.endpoint({
    method: 'post', path: '/transfer-orders/:id/receive', summary: 'Receive the stock in the destination warehouse (in transit → transferred)', tags, auth: 'session',
    params: IdParam, body: TransferReceiveBody, middleware: can('edit'),
    success: { status: 200, description: 'Transfer order', schema: TransferOrderDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.receiveTransfer(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/transfer-orders/:id/void', summary: 'Void a transfer in transit or transferred (refused if stock would go negative)', tags, auth: 'session',
    params: IdParam, body: StockVoidBody, middleware: can('edit'),
    success: { status: 200, description: 'Voided', schema: TransferOrderDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.voidTransfer(req, params.id, body),
  });

  // ---- reports ----
  api.endpoint({
    method: 'get', path: '/inventory/reports/inventory-summary', summary: 'Inventory summary: quantity on hand per warehouse, in transit, reorder level and low-stock flag (no money)', tags, auth: 'session',
    query: InventorySummaryQuery, middleware: can('view'),
    success: { status: 200, description: 'Inventory summary', schema: InventorySummaryDto },
    errors: [400, 401, 403, 404], handler: (req, { query }) => c.inventorySummary(req, query),
  });
  api.endpoint({
    method: 'get', path: '/inventory/reports/valuation', summary: 'Inventory valuation summary as of a date (FIFO), compared with the Inventory Asset ledger balance', tags, auth: 'session',
    query: ValuationQuery, middleware: can('view', 'reports'),
    success: { status: 200, description: 'Valuation', schema: InventoryValuationDto },
    errors: [400, 401, 403, 404], handler: (req, { query }) => c.valuation(req, query),
  });
  api.endpoint({
    method: 'get', path: '/inventory/reports/movement-summary', summary: 'Stock movement summary for a period: opening, in, out and closing quantity and value per item', tags, auth: 'session',
    query: MovementSummaryQuery, middleware: can('view', 'reports'),
    success: { status: 200, description: 'Movement summary', schema: StockMovementSummaryDto },
    errors: [400, 401, 403, 404, 422], handler: (req, { query }) => c.movementSummary(req, query),
  });
}
