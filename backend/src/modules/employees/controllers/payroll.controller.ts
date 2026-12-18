import type { Request } from 'express';
import { contextOf, type ServiceContext } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { money, toDbDate } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toPayrollDto, toPayrollSummaryDto } from '../dto/payroll.dto.js';
import type { PayrollRunFull } from '../repositories/payroll.repository.js';
import type { PayrollService } from '../services/payroll.service.js';
import type { PayrollCreateInput, PayrollListQuery, PayrollPayInput, PayrollUpdateInput } from '../validators/payroll.schema.js';

/** HTTP layer of payroll runs (Module 11). */
export class PayrollController {
  constructor(private readonly payroll: PayrollService) {}

  private async full(ctx: ServiceContext, r: PayrollRunFull): Promise<EndpointResult> {
    const [journals, statutory] = await Promise.all([this.payroll.journalsOf(ctx, r.id), this.payroll.statutoryView(ctx, r)]);
    return { data: toPayrollDto(r, journals, statutory) };
  }

  async list(req: Request, q: z.output<typeof PayrollListQuery>): Promise<EndpointResult> {
    const { rows, total, sums } = await this.payroll.list(
      contextOf(req),
      { status: q.status, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined, search: q.search || undefined },
      q.sort,
      q,
    );
    const amount = (v: Parameters<typeof money>[0] | null) => (v === null ? '0.00' : money(v));
    return {
      data: rows.map(toPayrollSummaryDto),
      meta: { ...pageMeta(q, total), totals: { gross: amount(sums.grossTotal), deductions: amount(sums.deductionsTotal), net: amount(sums.netTotal) } },
    };
  }

  async defaults(req: Request): Promise<EndpointResult> {
    return { data: await this.payroll.defaults(contextOf(req)) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.payroll.get(ctx, id));
  }

  async create(req: Request, body: PayrollCreateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.payroll.create(ctx, body));
  }

  async update(req: Request, id: string, body: PayrollUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.payroll.update(ctx, id, body));
  }

  async recalculate(req: Request, id: string, version: number): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.payroll.recalculate(ctx, id, version));
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.payroll.delete(contextOf(req), id);
    return undefined;
  }

  async approve(req: Request, id: string, version: number): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.payroll.approve(ctx, id, version));
  }

  async pay(req: Request, id: string, body: PayrollPayInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.payroll.pay(ctx, id, body));
  }

  async void(req: Request, id: string, version: number, reason: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.payroll.void(ctx, id, version, reason));
  }
}
