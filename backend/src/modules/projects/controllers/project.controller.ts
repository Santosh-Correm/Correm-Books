import type { Request } from 'express';
import { contextOf, type ServiceContext } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toBillingSummaryDto, toProjectDto, toProjectInvoiceResultDto, toProjectSummaryDto, toTimeEntryDto } from '../dto/project.dto.js';
import type { ProjectBillingService } from '../services/project-billing.service.js';
import type { ProjectService } from '../services/project.service.js';
import type { TimeEntryService } from '../services/time-entry.service.js';
import type {
  ProjectCreateInput,
  ProjectInvoiceInput,
  ProjectListQuery,
  ProjectUpdateInput,
  StaffInput,
  StaffUpdateInput,
  TaskInput,
  TaskUpdateInput,
  TimeEntryCreateInput,
  TimeEntryListQuery,
  TimeEntryUpdateInput,
} from '../validators/project.schema.js';

/** HTTP layer of projects, tasks, staff, time entries and project invoicing (Module 12). */
export class ProjectController {
  constructor(
    private readonly projects: ProjectService,
    private readonly billing: ProjectBillingService,
    private readonly time: TimeEntryService,
  ) {}

  // ---- projects -------------------------------------------------------------------
  async list(req: Request, q: z.output<typeof ProjectListQuery>): Promise<EndpointResult> {
    const { rows, total, minutes } = await this.projects.list(contextOf(req), { status: q.status, customerId: q.customerId, billingMethod: q.billingMethod, search: q.search }, q);
    return { data: rows.map((r) => toProjectSummaryDto(r, minutes.get(r.id))), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return this.view(contextOf(req), id);
  }

  async staffOptions(req: Request): Promise<EndpointResult> {
    return { data: await this.projects.staffOptions(contextOf(req)) };
  }

  async summary(req: Request, id: string): Promise<EndpointResult> {
    return { data: toBillingSummaryDto(await this.billing.summary(contextOf(req), id)) };
  }

  async create(req: Request, body: ProjectCreateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const p = await this.projects.create(ctx, body);
    return this.view(ctx, p.id);
  }

  async update(req: Request, id: string, body: ProjectUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.projects.update(ctx, id, body);
    return this.view(ctx, id);
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.projects.delete(contextOf(req), id);
    return undefined;
  }

  async setStatus(req: Request, id: string, version: number, status: 'active' | 'inactive'): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.projects.setStatus(ctx, id, version, status);
    return this.view(ctx, id);
  }

  async invoice(req: Request, id: string, body: ProjectInvoiceInput): Promise<EndpointResult> {
    return { data: toProjectInvoiceResultDto(await this.billing.invoice(contextOf(req), id, body)) };
  }

  // ---- tasks and staff ------------------------------------------------------------
  async addTask(req: Request, id: string, body: TaskInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.projects.addTask(ctx, id, body);
    return this.view(ctx, id);
  }

  async updateTask(req: Request, id: string, taskId: string, body: TaskUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.projects.updateTask(ctx, id, taskId, body);
    return this.view(ctx, id);
  }

  async deleteTask(req: Request, id: string, taskId: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.projects.deleteTask(ctx, id, taskId);
    return this.view(ctx, id);
  }

  async addStaff(req: Request, id: string, body: StaffInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.projects.addStaff(ctx, id, body);
    return this.view(ctx, id);
  }

  async updateStaff(req: Request, id: string, staffId: string, body: StaffUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.projects.updateStaff(ctx, id, staffId, body);
    return this.view(ctx, id);
  }

  async deleteStaff(req: Request, id: string, staffId: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.projects.deleteStaff(ctx, id, staffId);
    return this.view(ctx, id);
  }

  // ---- time entries ---------------------------------------------------------------
  async listTime(req: Request, q: z.output<typeof TimeEntryListQuery>): Promise<EndpointResult> {
    const { rows, total, totals, names } = await this.time.list(
      contextOf(req),
      {
        projectId: q.projectId,
        employeeId: q.employeeId,
        taskId: q.taskId,
        from: q.from ? toDbDate(q.from) : undefined,
        to: q.to ? toDbDate(q.to) : undefined,
        billing: q.billing,
        billable: q.billable === undefined ? undefined : q.billable === 'true',
      },
      q,
    );
    return { data: rows.map((e) => toTimeEntryDto(e, names.get(e.employeeId) ?? 'Employee')), meta: { ...pageMeta(q, total), ...totals } };
  }

  async getTime(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const e = await this.time.get(ctx, id);
    return { data: toTimeEntryDto(e, await this.time.employeeName(ctx, e.employeeId)) };
  }

  async createTime(req: Request, body: TimeEntryCreateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const e = await this.time.create(ctx, body);
    return { data: toTimeEntryDto(e, await this.time.employeeName(ctx, e.employeeId)) };
  }

  async updateTime(req: Request, id: string, body: TimeEntryUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const e = await this.time.update(ctx, id, body);
    return { data: toTimeEntryDto(e, await this.time.employeeName(ctx, e.employeeId)) };
  }

  async deleteTime(req: Request, id: string): Promise<EndpointResult> {
    await this.time.delete(contextOf(req), id);
    return undefined;
  }

  private async view(ctx: ServiceContext, id: string): Promise<EndpointResult> {
    return { data: toProjectDto(await this.projects.view(ctx, id)) };
  }
}
