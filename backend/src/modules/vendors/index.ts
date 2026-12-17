/**
 * Module 2 — Vendors (public interface). Purchases uses vendorService to
 * validate vendors on documents; nothing outside this module writes the
 * vendor tables.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { FieldEncryptor } from '../../common/security/crypto.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { VendorController } from './controllers/vendor.controller.js';
import { registerVendorRoutes } from './routes/vendor.routes.js';
import { vendorService } from './services/vendor.service.js';

export { vendorService, VendorService } from './services/vendor.service.js';
export type { VendorFull } from './repositories/vendor.repository.js';

export function registerVendorsModule(api: ApiRouter, deps: { events: SecurityEventService; encryptor: FieldEncryptor }): void {
  vendorService.useEncryptor(deps.encryptor);
  registerVendorRoutes(api, new VendorController(vendorService), deps.events);
}
