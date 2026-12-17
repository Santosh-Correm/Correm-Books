/**
 * Module 7 — Items and inventory (public interface). Sales and Purchases
 * resolve items on documents through itemService.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { ItemController } from './controllers/item.controller.js';
import { registerItemRoutes } from './routes/item.routes.js';
import { itemService } from './services/item.service.js';

export { itemService, ItemService } from './services/item.service.js';

export function registerInventoryModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerItemRoutes(api, new ItemController(itemService), deps.events);
}
