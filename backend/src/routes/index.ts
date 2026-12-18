import type { ApiRouter } from '../common/http/endpoint.js';
import { FieldEncryptor } from '../common/security/crypto.js';
import type { Logger } from '../common/logging/logger.js';
import type { AppConfig } from '../config/env.js';
import { registerAccountingModule } from '../modules/accounting/index.js';
import { registerBankingModule } from '../modules/banking/index.js';
import { registerCustomersModule } from '../modules/customers/index.js';
import { registerDocumentsModule } from '../modules/documents/index.js';
import { registerEmployeesModule } from '../modules/employees/index.js';
import { registerExpensesModule } from '../modules/expenses/index.js';
import { registerGstModule } from '../modules/gst/index.js';
import { registerInventoryModule } from '../modules/inventory/index.js';
import { registerProjectsModule } from '../modules/projects/index.js';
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
  logger?: Logger;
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
  const encryptor = new FieldEncryptor(deps.config.encryption.activeKey, deps.config.encryption.previousKeys);
  registerVendorsModule(api, { events, encryptor }); // M02
  registerInventoryModule(api, { events }); // M07
  registerSalesModule(api, { events }); // M03
  registerPurchasesModule(api, { events }); // M04
  registerExpensesModule(api, { events }); // M10
  registerBankingModule(api, { events, encryptor }); // M06
  registerEmployeesModule(api, { events, encryptor }); // M11
  registerProjectsModule(api, { events }); // M12
  registerDocumentsModule(api, { events, dataDir: deps.config.dataDir, maxBytes: deps.config.attachments.maxBytes, ...(deps.logger ? { logger: deps.logger } : {}) }); // M16 documents
  registerReportsModule(api, { events }); // M09
  registerSecurityModule(api, deps); // M14
}
