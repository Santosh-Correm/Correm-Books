/**
 * Module 16 — Settings and financial preferences (public interface).
 * Other modules use settingsService for numbering, the lock date, defaults
 * and the business's GST state; they never read the settings tables directly.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { SettingsController } from './controllers/settings.controller.js';
import { registerSettingsRoutes } from './routes/settings.routes.js';
import { settingsService } from './services/settings.service.js';

export { settingsService, SettingsService } from './services/settings.service.js';
export type { DocumentType } from './constants/settings.constants.js';

export function registerSettingsModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerSettingsRoutes(api, new SettingsController(settingsService), deps.events);
}
