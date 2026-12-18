import type { Request, Response } from 'express';
import { contextOf, type ServiceContext } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta, type PageQuery } from '../../../common/pagination/pagination.js';
import { toCsv } from '../../../common/utils/csv.js';
import { fromDbDate, fromDbDateOrNull, money } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { EMPLOYEE_CSV_HEADER, toEmployeeCsvRow, toEmployeeDto, toEmployeeSummaryDto } from '../dto/employee.dto.js';
import type { EmployeeFull } from '../repositories/employee.repository.js';
import type { EmployeeService } from '../services/employee.service.js';
import type { PayrollService } from '../services/payroll.service.js';
import type { EmployeeCreateInput, EmployeeListQuery, EmployeeUpdateInput } from '../validators/employee.schema.js';

/** HTTP layer of employees (Module 11). */
export class EmployeeController {
  constructor(
    private readonly employees: EmployeeService,
    private readonly payroll: PayrollService,
  ) {}

  async list(req: Request, q: z.output<typeof EmployeeListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.employees.list(contextOf(req), { status: q.status, department: q.department || undefined, search: q.search || undefined }, q.sort, q);
    return { data: rows.map(toEmployeeSummaryDto), meta: pageMeta(q, total) };
  }

  private async full(ctx: ServiceContext, e: EmployeeFull): Promise<EndpointResult> {
    return { data: toEmployeeDto(e, await this.employees.usageOf(ctx, e.id)) };
  }

  async export(req: Request, res: Response): Promise<EndpointResult> {
    const rows = await this.employees.exportAll(contextOf(req));
    const csv = rows.length > 0 ? toCsv(rows.map(toEmployeeCsvRow)) : EMPLOYEE_CSV_HEADER;
    res.status(200).type('text/csv; charset=utf-8').attachment('employees.csv').send(csv);
    return undefined;
  }

  async departments(req: Request): Promise<EndpointResult> {
    return { data: await this.employees.departments(contextOf(req)) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.employees.get(ctx, id));
  }

  async create(req: Request, body: EmployeeCreateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.employees.create(ctx, body));
  }

  async update(req: Request, id: string, body: EmployeeUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.employees.update(ctx, id, body));
  }

  async setStatus(req: Request, id: string, version: number, status: 'active' | 'inactive'): Promise<EndpointResult> {
    const ctx = contextOf(req);
    return this.full(ctx, await this.employees.setStatus(ctx, id, version, status));
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.employees.delete(contextOf(req), id);
    return undefined;
  }

  async payrollHistory(req: Request, id: string, q: PageQuery): Promise<EndpointResult> {
    const { rows, total } = await this.payroll.historyOf(contextOf(req), id, q);
    return {
      data: rows.map((l) => ({
        payrollRunId: l.payrollRun.id,
        payrollNumber: l.payrollRun.payrollNumber,
        periodStart: fromDbDate(l.payrollRun.periodStart),
        periodEnd: fromDbDate(l.payrollRun.periodEnd),
        payDate: fromDbDate(l.payrollRun.payDate),
        status: l.payrollRun.status,
        paymentDate: fromDbDateOrNull(l.payrollRun.paymentDate),
        grossAmount: money(l.grossAmount),
        deductions: money(l.deductions),
        netAmount: money(l.netAmount),
      })),
      meta: pageMeta(q, total),
    };
  }
}
