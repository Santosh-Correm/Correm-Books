/**
 * Module 1 — Customers (public interface). Sales uses customerService to
 * validate customers on documents; nothing outside this module writes the
 * customer tables.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { CustomerController } from './controllers/customer.controller.js';
import { registerCustomerRoutes } from './routes/customer.routes.js';
import { customerService } from './services/customer.service.js';

export { customerService, CustomerService } from './services/customer.service.js';
export type { CustomerFull } from './repositories/customer.repository.js';

export function registerCustomersModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerCustomerRoutes(api, new CustomerController(customerService), deps.events);
}
