import type { Job } from 'bullmq';
import type { Logger } from '../../common/logging/logger.js';
import { todayIst } from '../../common/utils/db-values.js';
import type { ControlClient } from '../../database/prisma-client.js';
import { SYSTEM_ACTOR } from '../../database/tenant-context.js';
import type { TenantDatabaseManager } from '../../database/tenant-databases.js';
import type { OutboxDispatcher } from '../../events/outbox/outbox-dispatcher.js';
import { OutboxRepository } from '../../events/outbox/outbox.repository.js';
import { recurringBillService } from '../../modules/purchases/index.js';
import { recurringInvoiceService } from '../../modules/sales/index.js';
import { purgeExpiredSecurityState } from '../../platform/housekeeping.js';
import type { OrganisationRepository } from '../../platform/organisation/organisation.repository.js';
import type { SessionService } from '../../platform/session/session.service.js';
import type { JobQueues } from '../queues/job-queues.js';
import { JOBS, JobPayloads } from '../queues/queue-names.js';

export interface ProcessorDeps {
  control: ControlClient;
  organisations: OrganisationRepository;
  tenants: TenantDatabaseManager;
  sessions: SessionService;
  dispatcher: OutboxDispatcher;
  queues: JobQueues;
  logger: Logger;
}

/** Thrown for jobs that must not be retried (bad payload, organisation gone). */
export class DiscardJobError extends Error {
  readonly discard = true;
}

/**
 * Job guard: organisation jobs re-check, when they run, that the organisation
 * still exists and is active. Jobs for a deleted organisation are dropped.
 */
async function activeOrganisation(deps: ProcessorDeps, organisationId: number) {
  const org = await deps.control.organisation.findUnique({ where: { id: organisationId } });
  if (org?.status !== 'active') throw new DiscardJobError(`organisation ${String(organisationId)} is not active`);
  return org;
}

/**
 * One pass over every active organisation: recurring invoice and bill profiles
 * with an occurrence due on or before today (India) make their documents.
 * Generation is idempotent per (profile, occurrence date), so a pass that
 * overlaps another, or repeats after a crash, never makes a document twice.
 * A failing organisation is logged and skipped; the others still run.
 */
export async function runRecurringSweep(deps: Pick<ProcessorDeps, 'organisations' | 'tenants' | 'logger'>, now = new Date()) {
  const today = todayIst(now);
  const totals = { organisations: 0, invoices: 0, bills: 0, failed: 0 };
  for (const org of await deps.organisations.listActive()) {
    try {
      const ctx = { db: await deps.tenants.get(org.id), organisationId: org.id, actor: SYSTEM_ACTOR };
      const invoices = await recurringInvoiceService.generateAllDue(ctx, today);
      const bills = await recurringBillService.generateAllDue(ctx, today);
      totals.organisations += 1;
      totals.invoices += invoices.created;
      totals.bills += bills.created;
      totals.failed += invoices.failed + bills.failed;
      if (invoices.failed + bills.failed > 0) {
        deps.logger.warn({ organisationId: org.id, invoicesFailed: invoices.failed, billsFailed: bills.failed }, 'recurring sweep: some profiles could not generate');
      }
    } catch (err) {
      totals.failed += 1;
      deps.logger.warn({ organisationId: org.id, err: { message: (err as Error).message } }, 'recurring sweep skipped organisation');
    }
  }
  return totals;
}

export function createProcessor(deps: ProcessorDeps) {
  const outbox = new OutboxRepository();

  return async function process(job: Job): Promise<unknown> {
    const schema = JobPayloads[job.name as keyof typeof JobPayloads] as (typeof JobPayloads)[keyof typeof JobPayloads] | undefined;
    if (!schema) throw new DiscardJobError(`unknown job ${job.name}`);
    const parsed = schema.safeParse(job.data);
    if (!parsed.success) throw new DiscardJobError(`invalid payload for ${job.name}`);

    switch (job.name) {
      case JOBS.outboxDispatch: {
        const { organisationId } = parsed.data as { organisationId: number };
        await activeOrganisation(deps, organisationId);
        const db = await deps.tenants.get(organisationId);
        return deps.dispatcher.dispatch(db, organisationId);
      }
      case JOBS.outboxSweep: {
        // Safety net for lost nudges: enqueue a dispatch for every organisation with deliverable events.
        let nudged = 0;
        for (const org of await deps.organisations.listActive()) {
          try {
            if (await outbox.hasDeliverable(await deps.tenants.get(org.id))) {
              await deps.queues.nudgeOutbox(org.id);
              nudged += 1;
            }
          } catch (err) {
            deps.logger.warn({ organisationId: org.id, err: { message: (err as Error).message } }, 'outbox sweep skipped organisation');
          }
        }
        return { nudged };
      }
      case JOBS.housekeeping:
        return purgeExpiredSecurityState(deps.control, deps.sessions);
      case JOBS.recurringSweep:
        return runRecurringSweep(deps);
      default:
        throw new DiscardJobError(`no processor for ${job.name}`);
    }
  };
}
