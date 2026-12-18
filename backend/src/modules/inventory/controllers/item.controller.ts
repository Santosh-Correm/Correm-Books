import type { Request } from 'express';
import { contextOf, type ServiceContext } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import type { Item } from '../../../generated/tenant/client.js';
import type { z } from '../../../openapi/zod.js';
import { toItemDto } from '../dto/item.dto.js';
import type { ItemService } from '../services/item.service.js';
import type { StockService } from '../services/stock.service.js';
import type { ItemCreateInput, ItemListQuery, ItemStatusBody, ItemUpdateInput } from '../validators/item.schema.js';

/** HTTP layer of Module 7 (items). Tracked items carry their stock on hand. */
export class ItemController {
  constructor(
    private readonly items: ItemService,
    private readonly stock: StockService,
  ) {}

  async list(req: Request, q: z.output<typeof ItemListQuery>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const { rows, total } = await this.items.list(ctx, { status: q.status, itemType: q.itemType, search: q.search, sellable: q.sellable, purchasable: q.purchasable, trackInventory: q.trackInventory }, q.sort, q);
    const onHand = await this.stock.onHand(ctx, rows);
    return { data: rows.map((i) => toItemDto(i, onHand.get(i.id) ?? null)), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return { data: await this.dto(ctx, await this.items.get(ctx, id)) };
  }

  async create(req: Request, body: ItemCreateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return { data: await this.dto(ctx, await this.items.create(ctx, body)) };
  }

  async update(req: Request, id: string, body: ItemUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return { data: await this.dto(ctx, await this.items.update(ctx, id, body)) };
  }

  async setStatus(req: Request, id: string, body: z.output<typeof ItemStatusBody>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return { data: await this.dto(ctx, await this.items.setStatus(ctx, id, body.version, body.status)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.items.delete(contextOf(req), id);
    return undefined;
  }

  private async dto(ctx: ServiceContext, item: Item) {
    const onHand = await this.stock.onHand(ctx, [item]);
    return toItemDto(item, onHand.get(item.id) ?? null);
  }
}
