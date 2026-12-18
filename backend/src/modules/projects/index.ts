/**
 * Module 12 — Projects and timesheets (public interface).
 * Projects belong to customers (Module 1), staff are employees (Module 11),
 * and billing makes draft invoices through the Sales module (Module 3).
 * No other module writes the project tables.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { ProjectController } from './controllers/project.controller.js';
import { ProjectEvents } from './events/project.events.js';
import { registerProjectRoutes } from './routes/project.routes.js';
import { projectBillingService } from './services/project-billing.service.js';
import { projectService } from './services/project.service.js';
import { timeEntryService } from './services/time-entry.service.js';

export { projectService, ProjectService } from './services/project.service.js';
export { projectBillingService, ProjectBillingService } from './services/project-billing.service.js';
export { timeEntryService, TimeEntryService } from './services/time-entry.service.js';
export { ProjectEvents };

export function registerProjectsModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerProjectRoutes(api, new ProjectController(projectService, projectBillingService, timeEntryService), deps.events);
}
