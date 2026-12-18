import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import type { z } from '../../../openapi/zod.js';
import { tenantOf } from '../../../platform/permissions/access.middleware.js';
import { can } from '../../../platform/permissions/permissions.js';
import { toRecurringBillDto, toRecurringBillGenerationDto, toRecurringBillSummaryDto } from '../dto/recurring-bill.dto.js';
import type { RecurringBillService } from '../services/recurring-bill.service.js';
import type { RecurringBillCreateInput, RecurringBillListQuery, RecurringBillUpdateInput } from '../validators/recurring-bill.schema.js';

/** Whether the caller may approve bills (an auto-approving profile posts bills). */
const approverOf = (req: Request) => ({ mayApprove: can(tenantOf(req).role, 'purchases', 'approve') });

/** HTTP layer of recurring bills (Module 4). */
export class RecurringBillController {
  constructor(private readonly profiles: RecurringBillService) {}

  async list(req: Request, q: z.output<typeof RecurringBillListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.profiles.list(contextOf(req), { status: q.status, vendorId: q.vendorId, search: q.search }, q);
    return { data: rows.map(toRecurringBillSummaryDto), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: toRecurringBillDto(await this.profiles.view(contextOf(req), id)) };
  }

  async create(req: Request, body: RecurringBillCreateInput): Promise<EndpointResult> {
    return { data: toRecurringBillDto(await this.profiles.create(contextOf(req), body, approverOf(req))) };
  }

  async update(req: Request, id: string, body: RecurringBillUpdateInput): Promise<EndpointResult> {
    return { data: toRecurringBillDto(await this.profiles.update(contextOf(req), id, body, approverOf(req))) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.profiles.delete(contextOf(req), id);
    return undefined;
  }

  async stop(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toRecurringBillDto(await this.profiles.stop(contextOf(req), id, version)) };
  }

  async resume(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toRecurringBillDto(await this.profiles.resume(contextOf(req), id, version, approverOf(req))) };
  }

  async generate(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const result = await this.profiles.generate(ctx, id, approverOf(req));
    return { data: toRecurringBillGenerationDto(result, await this.profiles.view(ctx, id)) };
  }
}
