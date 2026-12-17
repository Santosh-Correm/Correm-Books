import { mkdir } from 'node:fs/promises';
import { createApp, type BuiltApp } from './app.js';
import { createLogger, type Logger } from './common/logging/logger.js';
import type { AppConfig } from './config/env.js';
import { createRedisClient, pingRedis } from './config/redis.js';
import { PrismaMigrator } from './database/migrations/prisma-migrator.js';
import { createControlClient, type ControlClient } from './database/prisma-client.js';
import { TenantDatabaseManager } from './database/tenant-databases.js';
import { configureTransactions, onAfterCommitError } from './database/transaction-manager.js';
import { EventBus } from './events/event-bus.js';
import { OutboxDispatcher } from './events/outbox/outbox-dispatcher.js';
import { JobQueues } from './jobs/queues/job-queues.js';
import { FixturePlatformAccessProvider } from './platform/auth/dev-fixtures.js';
import { OrganisationRepository } from './platform/organisation/organisation.repository.js';
import { TenantProvisioner } from './platform/organisation/tenant-provisioner.js';
import { HttpPlatformAccessProvider, type PlatformAccessProvider } from './platform/seat-access/platform-access.js';
import { initialiseOrganisation } from './modules/organisation-setup.js';

export interface Runtime extends BuiltApp {
  config: AppConfig;
  logger: Logger;
  control: ControlClient;
  organisations: OrganisationRepository;
  tenants: TenantDatabaseManager;
  controlMigrator: PrismaMigrator;
  tenantMigrator: PrismaMigrator;
  platformAccess: PlatformAccessProvider;
  eventBus: EventBus;
  dispatcher: OutboxDispatcher;
  queues: JobQueues;
  close: () => Promise<void>;
}

export interface RuntimeOverrides {
  logger?: Logger;
  platformAccess?: PlatformAccessProvider;
  /** Tests disable the post-write outbox nudge to control delivery themselves. */
  nudgeOutbox?: boolean;
}

/** Wires databases, migrations, providers, events, queues and the Express app from configuration. */
export async function createRuntime(config: AppConfig, overrides: RuntimeOverrides = {}): Promise<Runtime> {
  const logger = overrides.logger ?? createLogger(config);
  configureTransactions({ timeoutMs: config.db.transactionTimeoutMs, maxWaitMs: config.db.transactionMaxWaitMs });
  onAfterCommitError((err) => {
    logger.warn({ err }, 'after-commit work failed (the database change is committed)');
  });

  const control = createControlClient(
    {
      url: config.db.controlUrl,
      poolSize: 10,
      statementTimeoutMs: config.db.statementTimeoutMs,
      slowQueryMs: config.db.slowQueryMs,
      applicationName: 'correm-books-control',
    },
    logger,
  );
  const controlMigrator = new PrismaMigrator('control');
  const tenantMigrator = new PrismaMigrator('tenant');
  const tenants = new TenantDatabaseManager(
    {
      baseUrl: config.db.controlUrl,
      prefix: config.db.tenantPrefix,
      poolSize: config.db.tenantPoolSize,
      maxActive: config.db.tenantPoolMaxActive,
      idleMs: config.db.tenantPoolIdleMs,
      statementTimeoutMs: config.db.statementTimeoutMs,
      slowQueryMs: config.db.slowQueryMs,
      expectedMigrations: tenantMigrator.names,
    },
    logger,
  );
  const organisations = new OrganisationRepository(control);
  const provisioner = new TenantProvisioner(
    control,
    organisations,
    tenants,
    tenantMigrator,
    { adminUrl: config.db.controlUrl, isProduction: config.isProduction, protectedOrgIds: config.protectedOrgIds, initialise: initialiseOrganisation },
    logger,
  );

  let platformAccess = overrides.platformAccess;
  if (!platformAccess) {
    if (config.auth.mode === 'dev') {
      platformAccess = new FixturePlatformAccessProvider();
    } else {
      const { platformUrl, appSecret } = config.suite;
      if (!platformUrl || !appSecret) throw new Error('SUITE_PLATFORM_URL and SUITE_APP_SECRET are required in sso mode');
      platformAccess = new HttpPlatformAccessProvider({ platformUrl, appId: config.app.id, secret: appSecret }, logger);
    }
  }

  const redis = createRedisClient(config, 'correm-books-health');
  const queues = new JobQueues(config, logger);
  const eventBus = new EventBus();
  const dispatcher = new OutboxDispatcher(
    eventBus,
    { batchSize: config.outbox.batchSize, maxAttempts: config.outbox.maxAttempts, leaseSeconds: config.outbox.leaseSeconds },
    logger,
  );
  const nudge = overrides.nudgeOutbox !== false;

  await mkdir(config.dataDir, { recursive: true });
  const built = createApp({
    config,
    logger,
    control,
    organisations,
    tenants,
    provisioner,
    platformAccess,
    controlMigrator,
    tenantSchemaVersion: tenantMigrator.names.at(-1) ?? 'none',
    pingRedis: () => pingRedis(redis),
    onTenantWrite: (organisationId) => {
      if (nudge) void queues.nudgeOutbox(organisationId);
    },
  });

  return {
    ...built,
    config,
    logger,
    control,
    organisations,
    tenants,
    controlMigrator,
    tenantMigrator,
    platformAccess,
    eventBus,
    dispatcher,
    queues,
    close: async () => {
      await built.services.events.flush();
      await queues.close();
      redis.disconnect();
      await tenants.closeAll();
      await control.$disconnect();
    },
  };
}
