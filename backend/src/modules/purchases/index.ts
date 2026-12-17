/**
 * Module 4 — Purchases (public interface): purchase orders, bills, vendor credits and payments made. Depends on
 * Vendors, Items, GST, Settings and the Accounting engine through their public
 * services; no other module writes purchase tables.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { PurchaseOrderController } from './controllers/purchase-order.controller.js';
import { PurchasesController } from './controllers/purchases.controller.js';
import { VendorCreditController } from './controllers/vendor-credit.controller.js';
import { registerPurchaseOrderRoutes } from './routes/purchase-order.routes.js';
import { registerPurchaseRoutes } from './routes/purchases.routes.js';
import { registerVendorCreditRoutes } from './routes/vendor-credit.routes.js';
import { billService } from './services/bill.service.js';
import { purchaseOrderService } from './services/purchase-order.service.js';
import { vendorCreditService } from './services/vendor-credit.service.js';
import { vendorPaymentService } from './services/vendor-payment.service.js';

export { billService, BillService } from './services/bill.service.js';
export { vendorPaymentService, VendorPaymentService } from './services/vendor-payment.service.js';
export { vendorCreditService, VendorCreditService } from './services/vendor-credit.service.js';
export { purchaseOrderService, PurchaseOrderService } from './services/purchase-order.service.js';

export function registerPurchasesModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerPurchaseRoutes(api, new PurchasesController(billService, vendorPaymentService), deps.events);
  registerVendorCreditRoutes(api, new VendorCreditController(vendorCreditService), deps.events);
  registerPurchaseOrderRoutes(api, new PurchaseOrderController(purchaseOrderService), deps.events);
}
