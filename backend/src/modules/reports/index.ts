/**
 * Module 9 — Reports (read-only). Financial statements come from the ledger
 * through ledgerService; registers and ageing read documents. Reports never write.
 */
import type { ApiRouter } from '../../common/http/endpoint.js';
import type { SecurityEventService } from '../../platform/security-events/security-events.service.js';
import { ReportController } from './controllers/report.controller.js';
import { registerReportRoutes } from './routes/report.routes.js';
import { reportService } from './services/report.service.js';

export { reportService, ReportService } from './services/report.service.js';

export function registerReportsModule(api: ApiRouter, deps: { events: SecurityEventService }): void {
  registerReportRoutes(api, new ReportController(reportService), deps.events);
}
