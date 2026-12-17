/**
 * Module 4 — Purchases (public interface): bills and payments made. Depends on
 * Vendors, Items, GST, Settings and the Accounting engine through their public
 * services; no other module writes purchase tables.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { PurchasesController } from './controllers/purchases.controller.js';
import { registerPurchaseRoutes } from './routes/purchases.routes.js';
import { billService } from './services/bill.service.js';
import { vendorPaymentService } from './services/vendor-payment.service.js';

export { billService, BillService } from './services/bill.service.js';
export { vendorPaymentService, VendorPaymentService } from './services/vendor-payment.service.js';

export function registerPurchasesModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerPurchaseRoutes(api, new PurchasesController(billService, vendorPaymentService), deps.events);
}
