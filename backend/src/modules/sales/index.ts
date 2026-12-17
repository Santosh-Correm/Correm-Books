/**
 * Module 3 — Sales (public interface): invoices and payments received.
 * Depends on Customers, Items, GST, Settings and the Accounting engine through
 * their public services; no other module writes sales tables.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { SalesController } from './controllers/sales.controller.js';
import { registerSalesRoutes } from './routes/sales.routes.js';
import { invoiceService } from './services/invoice.service.js';
import { customerPaymentService } from './services/payment.service.js';

export { invoiceService, InvoiceService } from './services/invoice.service.js';
export { customerPaymentService, CustomerPaymentService } from './services/payment.service.js';

export function registerSalesModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerSalesRoutes(api, new SalesController(invoiceService, customerPaymentService), deps.events);
}
