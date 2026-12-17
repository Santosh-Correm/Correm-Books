import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { idempotentCreate } from '../../../common/http/idempotent.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toVendorCreditDto, toVendorCreditSummaryDto } from '../dto/vendor-credit.dto.js';
import type { VendorCreditService } from '../services/vendor-credit.service.js';
import type { VendorCreditApplyBody, VendorCreditCreateInput, VendorCreditListQuery, VendorCreditUpdateInput, VendorCreditRefundBody } from '../validators/vendor-credit.schema.js';

/** HTTP layer of vendor credits (Module 4). */
export class VendorCreditController {
  constructor(private readonly notes: VendorCreditService) {}

  async list(req: Request, q: z.output<typeof VendorCreditListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.notes.list(
      contextOf(req),
      { status: q.status, vendorId: q.vendorId, billId: q.billId, search: q.search, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined },
      q,
    );
    return { data: rows.map(toVendorCreditSummaryDto), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: toVendorCreditDto(await this.notes.get(contextOf(req), id)) };
  }

  async create(req: Request, body: VendorCreditCreateInput): Promise<EndpointResult> {
    return { data: toVendorCreditDto(await this.notes.create(contextOf(req), body)) };
  }

  async update(req: Request, id: string, body: VendorCreditUpdateInput): Promise<EndpointResult> {
    return { data: toVendorCreditDto(await this.notes.update(contextOf(req), id, body)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.notes.delete(contextOf(req), id);
    return undefined;
  }

  async approve(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toVendorCreditDto(await this.notes.approve(contextOf(req), id, version)) };
  }

  async apply(req: Request, id: string, body: z.output<typeof VendorCreditApplyBody>): Promise<EndpointResult> {
    return { data: toVendorCreditDto(await this.notes.apply(contextOf(req), id, body.applications, body.appliedDate)) };
  }

  async removeApplication(req: Request, id: string, applicationId: string): Promise<EndpointResult> {
    return { data: toVendorCreditDto(await this.notes.removeApplication(contextOf(req), id, applicationId)) };
  }

  refund(req: Request, res: Response, id: string, body: z.output<typeof VendorCreditRefundBody>): Promise<EndpointResult> {
    return idempotentCreate(req, res, `vendor-credits.refund:${id}`, body, async (txc) => toVendorCreditDto(await this.notes.refundIn(txc, id, body)));
  }

  async voidRefund(req: Request, id: string, refundId: string, reason: string): Promise<EndpointResult> {
    return { data: toVendorCreditDto(await this.notes.voidRefund(contextOf(req), id, refundId, reason)) };
  }

  async void(req: Request, id: string, reason: string): Promise<EndpointResult> {
    return { data: toVendorCreditDto(await this.notes.void(contextOf(req), id, reason)) };
  }
}
