import type { Request } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import type { z } from '../../../openapi/zod.js';
import { tenantOf } from '../../../platform/permissions/access.middleware.js';
import { can } from '../../../platform/permissions/permissions.js';
import { toRecurringGenerationDto, toRecurringInvoiceDto, toRecurringInvoiceSummaryDto } from '../dto/recurring-invoice.dto.js';
import type { ProfilePermissions, RecurringInvoiceService } from '../services/recurring-invoice.service.js';
import type { RecurringInvoiceCreateInput, RecurringInvoiceListQuery, RecurringInvoiceUpdateInput } from '../validators/recurring-invoice.schema.js';

/** Approving invoices automatically is reserved to people who may approve invoices themselves. */
const permissionsOf = (req: Request): ProfilePermissions => ({ canApprove: can(tenantOf(req).role, 'sales', 'approve') });

/** HTTP layer of recurring invoice profiles (Module 3). */
export class RecurringInvoiceController {
  constructor(private readonly profiles: RecurringInvoiceService) {}

  async list(req: Request, q: z.output<typeof RecurringInvoiceListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.profiles.list(contextOf(req), { status: q.status, customerId: q.customerId, search: q.search }, q);
    return { data: rows.map(toRecurringInvoiceSummaryDto), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: toRecurringInvoiceDto(await this.profiles.get(contextOf(req), id)) };
  }

  async create(req: Request, body: RecurringInvoiceCreateInput): Promise<EndpointResult> {
    return { data: toRecurringInvoiceDto(await this.profiles.create(contextOf(req), body, permissionsOf(req))) };
  }

  async update(req: Request, id: string, body: RecurringInvoiceUpdateInput): Promise<EndpointResult> {
    return { data: toRecurringInvoiceDto(await this.profiles.update(contextOf(req), id, body, permissionsOf(req))) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.profiles.delete(contextOf(req), id);
    return undefined;
  }

  async stop(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toRecurringInvoiceDto(await this.profiles.stop(contextOf(req), id, version)) };
  }

  async resume(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toRecurringInvoiceDto(await this.profiles.resume(contextOf(req), id, version, permissionsOf(req))) };
  }

  async generate(req: Request, id: string): Promise<EndpointResult> {
    return { data: toRecurringGenerationDto(await this.profiles.generate(contextOf(req), id, permissionsOf(req))) };
  }
}
