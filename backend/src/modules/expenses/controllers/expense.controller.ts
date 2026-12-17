import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { idempotentCreate } from '../../../common/http/idempotent.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toExpenseDto, toExpenseSummaryDto } from '../dto/expense.dto.js';
import type { ExpenseService } from '../services/expense.service.js';
import type { ExpenseCreateInput, ExpenseListQuery, ExpenseUpdateInput, ReimburseBody } from '../validators/expense.schema.js';

/** HTTP layer of expenses (Module 10). */
export class ExpenseController {
  constructor(private readonly expenses: ExpenseService) {}

  async list(req: Request, q: z.output<typeof ExpenseListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.expenses.list(
      contextOf(req),
      {
        status: q.status, paidBy: q.paidBy, vendorId: q.vendorId, customerId: q.customerId, search: q.search,
        billable: q.billable === undefined ? undefined : q.billable === 'true',
        from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined,
      },
      q.sort,
      q,
    );
    return { data: rows.map(toExpenseSummaryDto), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: toExpenseDto(await this.expenses.get(contextOf(req), id)) };
  }

  async create(req: Request, body: ExpenseCreateInput): Promise<EndpointResult> {
    return { data: toExpenseDto(await this.expenses.create(contextOf(req), body)) };
  }

  async update(req: Request, id: string, body: ExpenseUpdateInput): Promise<EndpointResult> {
    return { data: toExpenseDto(await this.expenses.update(contextOf(req), id, body)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.expenses.delete(contextOf(req), id);
    return undefined;
  }

  async submit(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toExpenseDto(await this.expenses.submit(contextOf(req), id, version)) };
  }

  async approve(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toExpenseDto(await this.expenses.approve(contextOf(req), id, version)) };
  }

  async reject(req: Request, id: string, version: number, reason: string): Promise<EndpointResult> {
    return { data: toExpenseDto(await this.expenses.reject(contextOf(req), id, version, reason)) };
  }

  reimburse(req: Request, res: Response, id: string, body: z.output<typeof ReimburseBody>): Promise<EndpointResult> {
    return idempotentCreate(req, res, `expenses.reimburse:${id}`, body, async (txc) => toExpenseDto(await this.expenses.reimburseIn(txc, id, body)));
  }

  async voidReimbursement(req: Request, id: string, reason: string): Promise<EndpointResult> {
    return { data: toExpenseDto(await this.expenses.voidReimbursement(contextOf(req), id, reason)) };
  }

  async void(req: Request, id: string, reason: string): Promise<EndpointResult> {
    return { data: toExpenseDto(await this.expenses.void(contextOf(req), id, reason)) };
  }
}
