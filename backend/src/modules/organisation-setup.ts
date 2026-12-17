import type { TenantClient } from '../database/prisma-client.js';
import { inTransaction } from '../database/transaction-manager.js';
import { accountService } from './accounting/index.js';
import { taxRateService } from './gst/index.js';
import { settingsService } from './settings/index.js';

/**
 * Defaults every new organisation starts with, created in one transaction when
 * its database is provisioned: organisation settings, payment terms and number
 * series (M16), the chart of accounts with its system accounts (M05) and the
 * GST rate list (M08). Every value can be changed afterwards. Idempotent
 * (existing rows are kept), so a retried provisioning is safe.
 */
export async function initialiseOrganisation(db: TenantClient, org: { id: number; name: string }): Promise<void> {
  await inTransaction(db, async (tx) => {
    await settingsService.seedDefaults(tx, org.id, org.name);
    await accountService.seedDefaults(tx, org.id);
    await taxRateService.seedDefaults(tx, org.id);
  });
}
