import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import type { z } from '../../../openapi/zod.js';
import { toBudgetDto, toBudgetPrefillDto, toBudgetSummaryDto, toBudgetVsActualsDto } from '../dto/budget.dto.js';
import type { BudgetService } from '../services/budget.service.js';
import { splitIds, type BudgetCreateBody, type BudgetListQuery, type BudgetPrefillQuery, type BudgetUpdateBody, type BudgetVsActualsQuery } from '../validators/budget.schema.js';

/** HTTP layer of budgets (Module 5). */
export class BudgetController {
  constructor(private readonly budgets: BudgetService) {}

  async list(req: Request, q: z.output<typeof BudgetListQuery>): Promise<EndpointResult> {
    return { data: (await this.budgets.list(contextOf(req), { fiscalYear: q.fiscalYear })).map(toBudgetSummaryDto) };
  }

  async fiscalYears(req: Request): Promise<EndpointResult> {
    return { data: await this.budgets.fiscalYears(contextOf(req)) };
  }

  async prefill(req: Request, q: z.output<typeof BudgetPrefillQuery>): Promise<EndpointResult> {
    return { data: toBudgetPrefillDto(await this.budgets.prefill(contextOf(req), { fiscalYear: q.fiscalYear, period: q.period, accountIds: splitIds(q.accountIds), adjustPercent: q.adjustPercent })) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return { data: toBudgetDto(await this.budgets.get(ctx, id)) };
  }

  async vsActuals(req: Request, id: string, q: z.output<typeof BudgetVsActualsQuery>): Promise<EndpointResult> {
    return { data: toBudgetVsActualsDto(await this.budgets.vsActuals(contextOf(req), id, q.through)) };
  }

  async create(req: Request, body: z.output<typeof BudgetCreateBody>): Promise<EndpointResult> {
    return { data: toBudgetDto(await this.budgets.create(contextOf(req), body)) };
  }

  async update(req: Request, id: string, body: z.output<typeof BudgetUpdateBody>): Promise<EndpointResult> {
    return { data: toBudgetDto(await this.budgets.update(contextOf(req), id, body)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.budgets.delete(contextOf(req), id);
    return undefined;
  }
}
