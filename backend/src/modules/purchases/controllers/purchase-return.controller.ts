import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toPurchaseReturnDto, toPurchaseReturnSummaryDto, toReturnableQuantitiesDto } from '../dto/purchase-return.dto.js';
import { toVendorCreditDto } from '../dto/vendor-credit.dto.js';
import type { PurchaseReturnService } from '../services/purchase-return.service.js';
import type { PurchaseReturnCreateInput, PurchaseReturnListQuery, PurchaseReturnUpdateInput, PurchaseReturnVoidBody } from '../validators/purchase-return.schema.js';

/** HTTP layer of purchase returns (Module 4). */
export class PurchaseReturnController {
  constructor(private readonly returns: PurchaseReturnService) {}

  async list(req: Request, q: z.output<typeof PurchaseReturnListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.returns.list(
      contextOf(req),
      { status: q.status, vendorId: q.vendorId, billId: q.billId, search: q.search, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined },
      q,
    );
    return { data: rows.map(toPurchaseReturnSummaryDto), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: toPurchaseReturnDto(await this.returns.get(contextOf(req), id)) };
  }

  async returnable(req: Request, billId: string, excludePurchaseReturnId: string | undefined): Promise<EndpointResult> {
    return { data: toReturnableQuantitiesDto(await this.returns.returnable(contextOf(req), billId, excludePurchaseReturnId)) };
  }

  async create(req: Request, body: PurchaseReturnCreateInput): Promise<EndpointResult> {
    return { data: toPurchaseReturnDto(await this.returns.create(contextOf(req), body)) };
  }

  async update(req: Request, id: string, body: PurchaseReturnUpdateInput): Promise<EndpointResult> {
    return { data: toPurchaseReturnDto(await this.returns.update(contextOf(req), id, body)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.returns.delete(contextOf(req), id);
    return undefined;
  }

  async markReturned(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toPurchaseReturnDto(await this.returns.markReturned(contextOf(req), id, version)) };
  }

  async void(req: Request, id: string, body: z.output<typeof PurchaseReturnVoidBody>): Promise<EndpointResult> {
    return { data: toPurchaseReturnDto(await this.returns.void(contextOf(req), id, body)) };
  }

  async createVendorCredit(req: Request, id: string): Promise<EndpointResult> {
    return { data: toVendorCreditDto(await this.returns.createVendorCredit(contextOf(req), id)) };
  }
}
