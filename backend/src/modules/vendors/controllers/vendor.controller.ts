import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { fromDbDateOrNull, money } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toCsv, toVendorDto, toVendorSummaryDto } from '../dto/vendor.dto.js';
import type { VendorService } from '../services/vendor.service.js';
import type { VendorCreateInput, VendorListQuery, VendorUpdateInput, DuplicateCheckQuery, ImportBody, StatementQuery, StatusBody } from '../validators/vendor.schema.js';

/** HTTP layer of Module 2. */
export class VendorController {
  constructor(private readonly vendors: VendorService) {}

  async list(req: Request, q: z.output<typeof VendorListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.vendors.list(contextOf(req), { status: q.status, search: q.search, gstTreatment: q.gstTreatment }, q.sort, q);
    return { data: rows.map((r) => toVendorSummaryDto(r.vendor, r.payable)), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const [c, payable] = await Promise.all([this.vendors.get(ctx, id), this.vendors.payable(ctx, id)]);
    return { data: toVendorDto(c, payable) };
  }

  async create(req: Request, body: VendorCreateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const c = await this.vendors.create(ctx, body);
    return { data: toVendorDto(c, await this.vendors.payable(ctx, c.id)) };
  }

  async update(req: Request, id: string, body: VendorUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const c = await this.vendors.update(ctx, id, body);
    return { data: toVendorDto(c, await this.vendors.payable(ctx, id)) };
  }

  async setStatus(req: Request, id: string, body: z.output<typeof StatusBody>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const c = await this.vendors.setStatus(ctx, id, body.version, body.status);
    return { data: toVendorDto(c, await this.vendors.payable(ctx, id)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.vendors.delete(contextOf(req), id);
    return undefined;
  }

  async duplicates(req: Request, q: z.output<typeof DuplicateCheckQuery>): Promise<EndpointResult> {
    const rows = await this.vendors.possibleDuplicates(contextOf(req), q);
    return { data: rows.map((c) => ({ id: c.id, displayName: c.displayName, gstin: c.gstin, pan: c.pan, email: c.email, status: c.status })) };
  }

  async statement(req: Request, id: string, q: z.output<typeof StatementQuery>): Promise<EndpointResult> {
    return { data: await this.vendors.statement(contextOf(req), id, q.from, q.to, q) };
  }

  async import(req: Request, body: z.output<typeof ImportBody>): Promise<EndpointResult> {
    return { data: await this.vendors.import(contextOf(req), body.rows) };
  }

  async export(req: Request, res: Response): Promise<EndpointResult> {
    const rows = await this.vendors.exportAll(contextOf(req));
    const csv = toCsv(
      rows.map((c) => {
        const billing = c.addresses.find((a) => a.kind === 'billing' && a.isDefault) ?? c.addresses.find((a) => a.kind === 'billing');
        return {
          displayName: c.displayName, companyName: c.companyName, email: c.email, phone: c.phone, mobile: c.mobile,
          gstTreatment: c.gstTreatment, gstin: c.gstin, pan: c.pan, sourceOfSupply: c.sourceOfSupply, paymentTermDays: c.paymentTermDays,
          openingBalance: money(c.openingBalance),
          openingBalanceDate: fromDbDateOrNull(c.openingBalanceDate), status: c.status,
          billingLine1: billing?.line1 ?? null, billingCity: billing?.city ?? null, billingState: billing?.stateCode ?? null, billingPostalCode: billing?.postalCode ?? null,
        };
      }),
    );
    res.status(200).type('text/csv; charset=utf-8').attachment('vendors.csv').send(csv);
    return undefined;
  }
}
