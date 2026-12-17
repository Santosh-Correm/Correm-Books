/**
 * Module 14 — Security & user management (public interface).
 *
 * Identity, organisations, seats and roles are owned by Correm Suite; this
 * module exposes the caller's context, the organisation's audit history and
 * the caller's sessions. Other modules use only what is exported here.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { AppConfig } from '../../config/env.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import type { SessionService } from '../../platform/session/session.service.js';
import { SecurityController } from './controllers/security.controller.js';
import { registerSecurityRoutes } from './routes/security.routes.js';
import { auditService } from './services/audit.service.js';

export { auditService, diffFields, AuditService, type AuditEntry } from './services/audit.service.js';

export function registerSecurityModule(api: ApiRouter, deps: { config: AppConfig; sessions: SessionService; events: SecurityEventService }): void {
  const controller = new SecurityController({ ...deps, audit: auditService });
  registerSecurityRoutes(api, controller, deps.events);
}
