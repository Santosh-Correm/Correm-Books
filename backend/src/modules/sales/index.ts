/**
 * Module 3 — Sales (public interface): estimates, sales orders, delivery
 * challans, invoices, recurring invoices, credit notes and payments received.
 * Depends on Customers, Items, GST, Settings and the Accounting engine through
 * their public services; no other module writes sales tables.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { CreditNoteController } from './controllers/credit-note.controller.js';
import { DeliveryChallanController } from './controllers/delivery-challan.controller.js';
import { OrderController } from './controllers/order.controller.js';
import { RecurringInvoiceController } from './controllers/recurring-invoice.controller.js';
import { SalesController } from './controllers/sales.controller.js';
import { registerCreditNoteRoutes } from './routes/credit-note.routes.js';
import { registerDeliveryChallanRoutes } from './routes/delivery-challan.routes.js';
import { registerOrderRoutes } from './routes/order.routes.js';
import { registerRecurringInvoiceRoutes } from './routes/recurring-invoice.routes.js';
import { registerSalesRoutes } from './routes/sales.routes.js';
import { creditNoteService } from './services/credit-note.service.js';
import { deliveryChallanService } from './services/delivery-challan.service.js';
import { estimateService } from './services/estimate.service.js';
import { invoiceService } from './services/invoice.service.js';
import { customerPaymentService } from './services/payment.service.js';
import { recurringInvoiceService } from './services/recurring-invoice.service.js';
import { salesOrderService } from './services/sales-order.service.js';

export { invoiceService, InvoiceService } from './services/invoice.service.js';
export { customerPaymentService, CustomerPaymentService } from './services/payment.service.js';
export { creditNoteService, CreditNoteService } from './services/credit-note.service.js';
export { estimateService, EstimateService } from './services/estimate.service.js';
export { salesOrderService, SalesOrderService } from './services/sales-order.service.js';
export { deliveryChallanService, DeliveryChallanService } from './services/delivery-challan.service.js';
/** The scheduler calls recurringInvoiceService.generateAllDue(ctx, today) once per organisation and pass. */
export { recurringInvoiceService, RecurringInvoiceService } from './services/recurring-invoice.service.js';

export function registerSalesModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerSalesRoutes(api, new SalesController(invoiceService, customerPaymentService), deps.events);
  registerCreditNoteRoutes(api, new CreditNoteController(creditNoteService), deps.events);
  registerOrderRoutes(api, new OrderController(estimateService, salesOrderService), deps.events);
  registerDeliveryChallanRoutes(api, new DeliveryChallanController(deliveryChallanService), deps.events);
  registerRecurringInvoiceRoutes(api, new RecurringInvoiceController(recurringInvoiceService), deps.events);
}
