import type { ApiRouter } from '../common/http/endpoint.js';
import { FieldEncryptor } from '../common/security/crypto.js';
import type { AppConfig } from '../config/env.js';
import { registerAccountingModule } from '../modules/accounting/index.js';
import { registerCustomersModule } from '../modules/customers/index.js';
import { registerGstModule } from '../modules/gst/index.js';
import { registerInventoryModule } from '../modules/inventory/index.js';
import { registerPurchasesModule } from '../modules/purchases/index.js';
import { registerReportsModule } from '../modules/reports/index.js';
import { registerSalesModule } from '../modules/sales/index.js';
import { registerSecurityModule } from '../modules/security/index.js';
import { registerSettingsModule } from '../modules/settings/index.js';
import { registerVendorsModule } from '../modules/vendors/index.js';
import type { SecurityEventService } from '../platform/security-events/security-events.service.js';
import type { SessionService } from '../platform/session/session.service.js';

export interface ModuleDependencies {
  config: AppConfig;
  sessions: SessionService;
  events: SecurityEventService;
}

/**
 * Business API (/api/v1). Every route registered here runs after the session,
 * organisation, seat and role checks, against the caller's organisation
 * database. Modules talk to each other only through their index.ts exports.
 */
export function registerV1Modules(api: ApiRouter, deps: ModuleDependencies): void {
  const { events } = deps;
  registerSettingsModule(api, { events }); // M16
  registerAccountingModule(api, { events }); // M05
  registerGstModule(api, { events }); // M08
  registerCustomersModule(api, { events }); // M01
  registerVendorsModule(api, { events, encryptor: new FieldEncryptor(deps.config.encryption.activeKey, deps.config.encryption.previousKeys) }); // M02
  registerInventoryModule(api, { events }); // M07
  registerSalesModule(api, { events }); // M03
  registerPurchasesModule(api, { events }); // M04
  registerReportsModule(api, { events }); // M09
  registerSecurityModule(api, deps); // M14
}
