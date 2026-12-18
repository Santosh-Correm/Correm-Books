import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate, todayIst } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toDeliveryChallanDto, toDeliveryChallanSummaryDto } from '../dto/delivery-challan.dto.js';
import { toInvoiceDto } from '../dto/sales.dto.js';
import type { DeliveryChallanService } from '../services/delivery-challan.service.js';
import type {
  ChallanInvoiceBody,
  ChallanVoidBody,
  DeliveryChallanCreateInput,
  DeliveryChallanListQuery,
  DeliveryChallanUpdateInput,
} from '../validators/delivery-challan.schema.js';

export type ChallanTransition = 'issue' | 'deliver' | 'return' | 'reopen';

/** HTTP layer of delivery challans (Module 3). */
export class DeliveryChallanController {
  constructor(private readonly challans: DeliveryChallanService) {}

  async list(req: Request, q: z.output<typeof DeliveryChallanListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.challans.list(
      contextOf(req),
      { status: q.status, challanType: q.challanType, customerId: q.customerId, search: q.search, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined },
      q,
    );
    return { data: rows.map(toDeliveryChallanSummaryDto), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: toDeliveryChallanDto(await this.challans.get(contextOf(req), id)) };
  }

  async create(req: Request, body: DeliveryChallanCreateInput): Promise<EndpointResult> {
    return { data: toDeliveryChallanDto(await this.challans.create(contextOf(req), body)) };
  }

  async update(req: Request, id: string, body: DeliveryChallanUpdateInput): Promise<EndpointResult> {
    return { data: toDeliveryChallanDto(await this.challans.update(contextOf(req), id, body)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.challans.delete(contextOf(req), id);
    return undefined;
  }

  async transition(req: Request, id: string, to: ChallanTransition, version: number): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const dc =
      to === 'issue'
        ? await this.challans.issue(ctx, id, version)
        : to === 'deliver'
          ? await this.challans.deliver(ctx, id, version)
          : to === 'return'
            ? await this.challans.markReturned(ctx, id, version)
            : await this.challans.reopen(ctx, id, version);
    return { data: toDeliveryChallanDto(dc) };
  }

  async void(req: Request, id: string, body: z.output<typeof ChallanVoidBody>): Promise<EndpointResult> {
    return { data: toDeliveryChallanDto(await this.challans.void(contextOf(req), id, body)) };
  }

  async invoice(req: Request, id: string, body: z.output<typeof ChallanInvoiceBody>): Promise<EndpointResult> {
    return { data: toInvoiceDto(await this.challans.createInvoice(contextOf(req), id, body), todayIst()) };
  }
}
