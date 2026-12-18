import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { toCsv } from '../../../common/utils/csv.js';
import { auditService } from '../../security/index.js';
import { STATUTORY_SUMMARY_CSV_HEADER, statutorySummaryCsvRows } from '../dto/statutory.dto.js';
import type { StatutoryService } from '../services/statutory.service.js';
import type { StatutorySettingsInput, StatutorySummaryInput } from '../validators/statutory.schema.js';

/** HTTP layer of the statutory payroll settings and summary (Module 11). */
export class StatutoryController {
  constructor(private readonly statutory: StatutoryService) {}

  async get(req: Request): Promise<EndpointResult> {
    return { data: await this.statutory.view(contextOf(req)) };
  }

  async update(req: Request, body: StatutorySettingsInput): Promise<EndpointResult> {
    return { data: await this.statutory.update(contextOf(req), body) };
  }

  async defaultAccounts(req: Request): Promise<EndpointResult> {
    return { data: await this.statutory.createDefaultAccounts(contextOf(req)) };
  }

  async summary(req: Request, q: StatutorySummaryInput): Promise<EndpointResult> {
    return { data: await this.statutory.summary(contextOf(req), q.from, q.to) };
  }

  async exportSummary(req: Request, q: StatutorySummaryInput, res: Response): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const summary = await this.statutory.summary(ctx, q.from, q.to);
    const rows = statutorySummaryCsvRows(summary);
    await auditService.record(ctx.db, ctx.organisationId, ctx.actor, { action: 'payroll_statutory_summary.exported', entityType: 'payroll_statutory_settings', entityId: ctx.organisationId, metadata: { from: q.from, to: q.to, employees: summary.employees.length } });
    const csv = rows.length > 0 ? toCsv(rows) : STATUTORY_SUMMARY_CSV_HEADER;
    res.status(200).type('text/csv; charset=utf-8').attachment(`statutory-deductions-${q.from}-to-${q.to}.csv`).send(csv);
    return undefined;
  }
}
