import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate, todayIst } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toPurchaseOrderDto, toPurchaseOrderSummaryDto } from '../dto/purchase-order.dto.js';
import { toBillDto } from '../dto/purchases.dto.js';
import type { PurchaseOrderService } from '../services/purchase-order.service.js';
import type { PurchaseOrderBillBody, PurchaseOrderCreateInput, PurchaseOrderListQuery, PurchaseOrderUpdateInput, PurchaseOrderVoidBody } from '../validators/purchase-order.schema.js';

/** HTTP layer of purchase orders (Module 4). */
export class PurchaseOrderController {
  constructor(private readonly orders: PurchaseOrderService) {}

  async list(req: Request, q: z.output<typeof PurchaseOrderListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.orders.list(
      contextOf(req),
      { status: q.status, vendorId: q.vendorId, search: q.search, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined },
      q,
    );
    return { data: rows.map(toPurchaseOrderSummaryDto), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: toPurchaseOrderDto(await this.orders.view(contextOf(req), id)) };
  }

  async create(req: Request, body: PurchaseOrderCreateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const po = await this.orders.create(ctx, body);
    return { data: toPurchaseOrderDto(await this.orders.view(ctx, po.id)) };
  }

  async update(req: Request, id: string, body: PurchaseOrderUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.orders.update(ctx, id, body);
    return { data: toPurchaseOrderDto(await this.orders.view(ctx, id)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.orders.delete(contextOf(req), id);
    return undefined;
  }

  async transition(req: Request, id: string, to: 'issue' | 'close' | 'reopen', version: number): Promise<EndpointResult> {
    const ctx = contextOf(req);
    if (to === 'issue') await this.orders.issue(ctx, id, version);
    else if (to === 'close') await this.orders.close(ctx, id, version);
    else await this.orders.reopen(ctx, id, version);
    return { data: toPurchaseOrderDto(await this.orders.view(ctx, id)) };
  }

  async void(req: Request, id: string, body: z.output<typeof PurchaseOrderVoidBody>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.orders.void(ctx, id, body);
    return { data: toPurchaseOrderDto(await this.orders.view(ctx, id)) };
  }

  async bill(req: Request, id: string, body: z.output<typeof PurchaseOrderBillBody>): Promise<EndpointResult> {
    return { data: toBillDto(await this.orders.createBill(contextOf(req), id, body), todayIst()) };
  }
}
