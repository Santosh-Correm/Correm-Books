import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import type { z } from '../../../openapi/zod.js';
import { toItemDto } from '../dto/item.dto.js';
import type { ItemService } from '../services/item.service.js';
import type { ItemCreateInput, ItemListQuery, ItemStatusBody, ItemUpdateInput } from '../validators/item.schema.js';

/** HTTP layer of Module 7 (items). */
export class ItemController {
  constructor(private readonly items: ItemService) {}

  async list(req: Request, q: z.output<typeof ItemListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.items.list(contextOf(req), { status: q.status, itemType: q.itemType, search: q.search, sellable: q.sellable, purchasable: q.purchasable }, q.sort, q);
    return { data: rows.map(toItemDto), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: toItemDto(await this.items.get(contextOf(req), id)) };
  }

  async create(req: Request, body: ItemCreateInput): Promise<EndpointResult> {
    return { data: toItemDto(await this.items.create(contextOf(req), body)) };
  }

  async update(req: Request, id: string, body: ItemUpdateInput): Promise<EndpointResult> {
    return { data: toItemDto(await this.items.update(contextOf(req), id, body)) };
  }

  async setStatus(req: Request, id: string, body: z.output<typeof ItemStatusBody>): Promise<EndpointResult> {
    return { data: toItemDto(await this.items.setStatus(contextOf(req), id, body.version, body.status)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.items.delete(contextOf(req), id);
    return undefined;
  }
}
