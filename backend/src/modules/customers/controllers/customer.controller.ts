import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { fromDbDateOrNull, money } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toCsv, toCustomerDto, toCustomerSummaryDto } from '../dto/customer.dto.js';
import type { CustomerService } from '../services/customer.service.js';
import type { CustomerCreateInput, CustomerListQuery, CustomerUpdateInput, DuplicateCheckQuery, ImportBody, StatementQuery, StatusBody } from '../validators/customer.schema.js';

/** HTTP layer of Module 1. */
export class CustomerController {
  constructor(private readonly customers: CustomerService) {}

  async list(req: Request, q: z.output<typeof CustomerListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.customers.list(contextOf(req), { status: q.status, search: q.search, gstTreatment: q.gstTreatment }, q.sort, q);
    return { data: rows.map((r) => toCustomerSummaryDto(r.customer, r.receivable)), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const [c, receivable] = await Promise.all([this.customers.get(ctx, id), this.customers.receivable(ctx, id)]);
    return { data: toCustomerDto(c, receivable) };
  }

  async create(req: Request, body: CustomerCreateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const c = await this.customers.create(ctx, body);
    return { data: toCustomerDto(c, await this.customers.receivable(ctx, c.id)) };
  }

  async update(req: Request, id: string, body: CustomerUpdateInput): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const c = await this.customers.update(ctx, id, body);
    return { data: toCustomerDto(c, await this.customers.receivable(ctx, id)) };
  }

  async setStatus(req: Request, id: string, body: z.output<typeof StatusBody>): Promise<EndpointResult> {
    const ctx = contextOf(req);
    const c = await this.customers.setStatus(ctx, id, body.version, body.status);
    return { data: toCustomerDto(c, await this.customers.receivable(ctx, id)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.customers.delete(contextOf(req), id);
    return undefined;
  }

  async duplicates(req: Request, q: z.output<typeof DuplicateCheckQuery>): Promise<EndpointResult> {
    const rows = await this.customers.possibleDuplicates(contextOf(req), q);
    return { data: rows.map((c) => ({ id: c.id, displayName: c.displayName, gstin: c.gstin, pan: c.pan, email: c.email, status: c.status })) };
  }

  async statement(req: Request, id: string, q: z.output<typeof StatementQuery>): Promise<EndpointResult> {
    return { data: await this.customers.statement(contextOf(req), id, q.from, q.to, q) };
  }

  async import(req: Request, body: z.output<typeof ImportBody>): Promise<EndpointResult> {
    return { data: await this.customers.import(contextOf(req), body.rows) };
  }

  async export(req: Request, res: Response): Promise<EndpointResult> {
    const rows = await this.customers.exportAll(contextOf(req));
    const csv = toCsv(
      rows.map((c) => {
        const billing = c.addresses.find((a) => a.kind === 'billing' && a.isDefault) ?? c.addresses.find((a) => a.kind === 'billing');
        return {
          displayName: c.displayName, customerType: c.customerType, companyName: c.companyName, email: c.email, phone: c.phone, mobile: c.mobile,
          gstTreatment: c.gstTreatment, gstin: c.gstin, pan: c.pan, placeOfSupply: c.placeOfSupply, paymentTermDays: c.paymentTermDays,
          creditLimit: c.creditLimit === null ? null : money(c.creditLimit), openingBalance: money(c.openingBalance),
          openingBalanceDate: fromDbDateOrNull(c.openingBalanceDate), status: c.status,
          billingLine1: billing?.line1 ?? null, billingCity: billing?.city ?? null, billingState: billing?.stateCode ?? null, billingPostalCode: billing?.postalCode ?? null,
        };
      }),
    );
    res.status(200).type('text/csv; charset=utf-8').attachment('customers.csv').send(csv);
    return undefined;
  }
}
