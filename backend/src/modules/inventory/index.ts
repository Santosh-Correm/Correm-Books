/**
 * Module 7 — Items and inventory (public interface). Sales and Purchases
 * resolve items on documents through itemService, and tell stockService when
 * a document with tracked items is approved or voided (stock movements and
 * the separate stock journal). Warehouses, opening stock, inventory
 * adjustments, transfer orders and inventory reports live here too.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { ItemController } from './controllers/item.controller.js';
import { StockController } from './controllers/stock.controller.js';
import { registerItemRoutes } from './routes/item.routes.js';
import { registerStockRoutes } from './routes/stock.routes.js';
import { adjustmentService } from './services/adjustment.service.js';
import { itemService } from './services/item.service.js';
import { stockReportService } from './services/stock-report.service.js';
import { stockService } from './services/stock.service.js';
import { transferOrderService } from './services/transfer-order.service.js';
import { warehouseService } from './services/warehouse.service.js';

export { itemService, ItemService } from './services/item.service.js';
export { stockService, StockService, STOCK_JOURNAL_SOURCE, type StockDocument, type StockDocumentType } from './services/stock.service.js';
export { warehouseService, WarehouseService } from './services/warehouse.service.js';

export function registerInventoryModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerItemRoutes(api, new ItemController(itemService, stockService), deps.events);
  registerStockRoutes(api, new StockController(warehouseService, stockService, adjustmentService, transferOrderService, stockReportService), deps.events);
}
