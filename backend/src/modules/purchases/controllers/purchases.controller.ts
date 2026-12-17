import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { idempotentCreate } from '../../../common/http/idempotent.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate, todayIst } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toBillDto, toBillSummaryDto, toVendorPaymentDto } from '../dto/purchases.dto.js';
import type { BillService } from '../services/bill.service.js';
import type { VendorPaymentService } from '../services/vendor-payment.service.js';
import type { BillCreateInput, BillListQuery, BillUpdateInput, VendorAllocationBody, VendorPaymentCreateBody, VendorPaymentListQuery } from '../validators/purchases.schema.js';

/** HTTP layer of Module 4. */
export class PurchasesController {
  constructor(
    private readonly bills: BillService,
    private readonly payments: VendorPaymentService,
  ) {}

  async listBills(req: Request, q: z.output<typeof BillListQuery>): Promise<EndpointResult> {
    const today = todayIst();
    const { rows, total } = await this.bills.list(
      contextOf(req),
      { status: q.status, vendorId: q.vendorId, search: q.search, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined, overdueOn: q.overdue ? toDbDate(today) : undefined },
      q.sort,
      q,
    );
    return { data: rows.map((r) => toBillSummaryDto(r, today)), meta: pageMeta(q, total) };
  }

  async getBill(req: Request, id: string): Promise<EndpointResult> {
    return { data: toBillDto(await this.bills.get(contextOf(req), id), todayIst()) };
  }

  async createBill(req: Request, body: BillCreateInput): Promise<EndpointResult> {
    return { data: toBillDto(await this.bills.create(contextOf(req), body), todayIst()) };
  }

  async updateBill(req: Request, id: string, body: BillUpdateInput): Promise<EndpointResult> {
    return { data: toBillDto(await this.bills.update(contextOf(req), id, body), todayIst()) };
  }

  async deleteBill(req: Request, id: string): Promise<EndpointResult> {
    await this.bills.delete(contextOf(req), id);
    return undefined;
  }

  async approveBill(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toBillDto(await this.bills.approve(contextOf(req), id, version), todayIst()) };
  }

  async voidBill(req: Request, id: string, reason: string): Promise<EndpointResult> {
    return { data: toBillDto(await this.bills.void(contextOf(req), id, reason), todayIst()) };
  }

  async listPayments(req: Request, q: z.output<typeof VendorPaymentListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.payments.list(contextOf(req), { vendorId: q.vendorId, status: q.status, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined }, q);
    return { data: rows.map(toVendorPaymentDto), meta: pageMeta(q, total) };
  }

  async getPayment(req: Request, id: string): Promise<EndpointResult> {
    return { data: toVendorPaymentDto(await this.payments.get(contextOf(req), id)) };
  }

  recordPayment(req: Request, res: Response, body: z.output<typeof VendorPaymentCreateBody>): Promise<EndpointResult> {
    return idempotentCreate(req, res, 'vendor-payments.create', body, async (txc) => toVendorPaymentDto(await this.payments.recordIn(txc, body)));
  }

  async allocatePayment(req: Request, id: string, body: z.output<typeof VendorAllocationBody>): Promise<EndpointResult> {
    return { data: toVendorPaymentDto(await this.payments.allocate(contextOf(req), id, body.allocations)) };
  }

  async voidPayment(req: Request, id: string, reason: string): Promise<EndpointResult> {
    return { data: toVendorPaymentDto(await this.payments.void(contextOf(req), id, reason)) };
  }
}
