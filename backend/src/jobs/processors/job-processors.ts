import type { Job } from 'bullmq';
import type { Logger } from '../../common/logging/logger.js';
import type { ControlClient } from '../../database/prisma-client.js';
import type { TenantDatabaseManager } from '../../database/tenant-databases.js';
import type { OutboxDispatcher } from '../../events/outbox/outbox-dispatcher.js';
import { OutboxRepository } from '../../events/outbox/outbox.repository.js';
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
      default:
        throw new DiscardJobError(`no processor for ${job.name}`);
    }
  };
}
