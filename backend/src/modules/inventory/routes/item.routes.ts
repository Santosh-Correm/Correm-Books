import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { requirePermission } from '../../../platform/permissions/access.middleware.js';
import type { Action } from '../../../platform/permissions/permissions.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { ItemController } from '../controllers/item.controller.js';
import { ItemDto } from '../dto/item.dto.js';
import { ItemCreateBody, ItemListQuery, ItemStatusBody, ItemUpdateBody } from '../validators/item.schema.js';

const tags = ['Items'];

/** Module 7 routes (mounted under /api/v1). */
export function registerItemRoutes(api: ApiRouter, c: ItemController, events: SecurityEventService): void {
  const can = (action: Action) => [requirePermission(events, 'items', action)];
  api.endpoint({
    method: 'get', path: '/items', summary: 'Items (search, filter, sort, paginate)', tags, auth: 'session',
    query: ItemListQuery, middleware: can('view'),
    success: { status: 200, description: 'Page of items', schema: z.array(ItemDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => c.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/items/:id', summary: 'One item', tags, auth: 'session',
    params: IdParam, middleware: can('view'),
    success: { status: 200, description: 'Item', schema: ItemDto },
    errors: [401, 403, 404], handler: (req, { params }) => c.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/items', summary: 'Create an item', tags, auth: 'session',
    description: 'Sales account defaults to Sales; purchase account to Cost of Goods Sold (goods) or General Expenses (services).',
    body: ItemCreateBody, middleware: can('create'),
    success: { status: 201, description: 'Created', schema: ItemDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => c.create(req, body),
  });
  api.endpoint({
    method: 'put', path: '/items/:id', summary: 'Update an item', tags, auth: 'session',
    params: IdParam, body: ItemUpdateBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: ItemDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => c.update(req, params.id, body),
  });
  api.endpoint({
    method: 'post', path: '/items/:id/status', summary: 'Activate or deactivate an item', tags, auth: 'session',
    params: IdParam, body: ItemStatusBody, middleware: can('edit'),
    success: { status: 200, description: 'Updated', schema: ItemDto },
    errors: [400, 401, 403, 404, 409], handler: (req, { params, body }) => c.setStatus(req, params.id, body),
  });
  api.endpoint({
    method: 'delete', path: '/items/:id', summary: 'Delete an unused item', tags, auth: 'session',
    params: IdParam, middleware: can('delete'),
    success: { status: 204, description: 'Deleted' },
    errors: [401, 403, 404, 409], handler: (req, { params }) => c.delete(req, params.id),
  });
}
