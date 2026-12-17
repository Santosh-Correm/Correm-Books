import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate, todayIst } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toEstimateDto, toEstimateSummaryDto, toSalesOrderDto, toSalesOrderSummaryDto } from '../dto/order.dto.js';
import { toInvoiceDto } from '../dto/sales.dto.js';
import type { EstimateService } from '../services/estimate.service.js';
import type { SalesOrderService } from '../services/sales-order.service.js';
import type {
  EstimateConvertBody,
  EstimateCreateInput,
  EstimateListQuery,
  EstimateUpdateInput,
  OrderInvoiceBody,
  OrderVoidBody,
  SalesOrderCreateInput,
  SalesOrderListQuery,
  SalesOrderUpdateInput,
} from '../validators/order.schema.js';

const dateRange = (q: { from?: string | undefined; to?: string | undefined }) => ({ from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined });

/** HTTP layer of estimates and sales orders (Module 3). */
export class OrderController {
  constructor(
    private readonly estimates: EstimateService,
    private readonly orders: SalesOrderService,
  ) {}

  // ---- estimates ------------------------------------------------------------------
  async listEstimates(req: Request, q: z.output<typeof EstimateListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.estimates.list(contextOf(req), { status: q.status, customerId: q.customerId, search: q.search, ...dateRange(q) }, q);
    return { data: rows.map(toEstimateSummaryDto), meta: pageMeta(q, total) };
  }

  async getEstimate(req: Request, id: string): Promise<EndpointResult> {
    return { data: toEstimateDto(await this.estimates.get(contextOf(req), id)) };
  }

  async createEstimate(req: Request, body: EstimateCreateInput): Promise<EndpointResult> {
    return { data: toEstimateDto(await this.estimates.create(contextOf(req), body)) };
  }

  async updateEstimate(req: Request, id: string, body: EstimateUpdateInput): Promise<EndpointResult> {
    return { data: toEstimateDto(await this.estimates.update(contextOf(req), id, body)) };
  }

  async deleteEstimate(req: Request, id: string): Promise<EndpointResult> {
    await this.estimates.delete(contextOf(req), id);
    return undefined;
  }

  async estimateTransition(req: Request, id: string, to: 'sent' | 'accepted' | 'declined', version: number): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const e = to === 'sent' ? await this.estimates.markSent(ctx, id, version) : to === 'accepted' ? await this.estimates.accept(ctx, id, version) : await this.estimates.decline(ctx, id, version);
    return { data: toEstimateDto(e) };
  }

  async convertEstimate(req: Request, id: string, body: z.output<typeof EstimateConvertBody>): Promise<EndpointResult> {
    const r = await this.estimates.convert(contextOf(req), id, body);
    return { data: { estimate: toEstimateDto(r.estimate), documentType: body.to, documentId: r.documentId, documentNumber: r.documentNumber } };
  }

  // ---- sales orders ---------------------------------------------------------------
  async listOrders(req: Request, q: z.output<typeof SalesOrderListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.orders.list(contextOf(req), { status: q.status, customerId: q.customerId, search: q.search, ...dateRange(q) }, q);
    return { data: rows.map(toSalesOrderSummaryDto), meta: pageMeta(q, total) };
  }

  async getOrder(req: Request, id: string): Promise<EndpointResult> {
    return { data: toSalesOrderDto(await this.orders.view(contextOf(req), id)) };
  }

  async createOrder(req: Request, body: SalesOrderCreateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const so = await this.orders.create(ctx, body);
    return { data: toSalesOrderDto(await this.orders.view(ctx, so.id)) };
  }

  async updateOrder(req: Request, id: string, body: SalesOrderUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.orders.update(ctx, id, body);
    return { data: toSalesOrderDto(await this.orders.view(ctx, id)) };
  }

  async deleteOrder(req: Request, id: string): Promise<EndpointResult> {
    await this.orders.delete(contextOf(req), id);
    return undefined;
  }

  async orderTransition(req: Request, id: string, to: 'confirm' | 'close' | 'reopen', version: number): Promise<EndpointResult> {
    const ctx = contextOf(req);
    if (to === 'confirm') await this.orders.confirm(ctx, id, version);
    else if (to === 'close') await this.orders.close(ctx, id, version);
    else await this.orders.reopen(ctx, id, version);
    return { data: toSalesOrderDto(await this.orders.view(ctx, id)) };
  }

  async voidOrder(req: Request, id: string, body: z.output<typeof OrderVoidBody>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.orders.void(ctx, id, body);
    return { data: toSalesOrderDto(await this.orders.view(ctx, id)) };
  }

  async invoiceOrder(req: Request, id: string, body: z.output<typeof OrderInvoiceBody>): Promise<EndpointResult> {
    return { data: toInvoiceDto(await this.orders.createInvoice(contextOf(req), id, body), todayIst()) };
  }
}
