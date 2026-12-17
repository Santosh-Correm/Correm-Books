import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { idempotentCreate } from '../../../common/http/idempotent.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate, todayIst } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { journalService } from '../../accounting/index.js';
import { toInvoiceDto, toInvoiceSummaryDto, toPaymentDto } from '../dto/sales.dto.js';
import type { InvoiceService } from '../services/invoice.service.js';
import type { CustomerPaymentService } from '../services/payment.service.js';
import type { AllocationBody, InvoiceCreateInput, InvoiceListQuery, InvoiceUpdateInput, PaymentCreateBody, PaymentListQuery } from '../validators/sales.schema.js';

/** HTTP layer of Module 3. */
export class SalesController {
  constructor(
    private readonly invoices: InvoiceService,
    private readonly payments: CustomerPaymentService,
  ) {}

  async listInvoices(req: Request, q: z.output<typeof InvoiceListQuery>): Promise<EndpointResult> {
    const today = todayIst();
    const { rows, total } = await this.invoices.list(
      contextOf(req),
      { status: q.status, customerId: q.customerId, search: q.search, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined, overdueOn: q.overdue ? toDbDate(today) : undefined },
      q.sort,
      q,
    );
    return { data: rows.map((r) => toInvoiceSummaryDto(r, today)), meta: pageMeta(q, total) };
  }

  async getInvoice(req: Request, id: string): Promise<EndpointResult> {
    return { data: toInvoiceDto(await this.invoices.get(contextOf(req), id), todayIst()) };
  }

  async createInvoice(req: Request, body: InvoiceCreateInput): Promise<EndpointResult> {
    return { data: toInvoiceDto(await this.invoices.create(contextOf(req), body), todayIst()) };
  }

  async updateInvoice(req: Request, id: string, body: InvoiceUpdateInput): Promise<EndpointResult> {
    return { data: toInvoiceDto(await this.invoices.update(contextOf(req), id, body), todayIst()) };
  }

  async deleteInvoice(req: Request, id: string): Promise<EndpointResult> {
    await this.invoices.delete(contextOf(req), id);
    return undefined;
  }

  async approveInvoice(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toInvoiceDto(await this.invoices.approve(contextOf(req), id, version), todayIst()) };
  }

  async markSent(req: Request, id: string): Promise<EndpointResult> {
    return { data: toInvoiceDto(await this.invoices.markSent(contextOf(req), id), todayIst()) };
  }

  async voidInvoice(req: Request, id: string, reason: string): Promise<EndpointResult> {
    return { data: toInvoiceDto(await this.invoices.void(contextOf(req), id, reason), todayIst()) };
  }

  async invoiceJournal(req: Request, id: string): Promise<EndpointResult> {
    const ctx = contextOf(req);
    await this.invoices.get(ctx, id);
    const entries = await journalService.bySource(ctx, 'invoice', id);
    return { data: entries.map((e) => ({ id: e.id, entryNumber: e.entryNumber.toString(), reversalOfId: e.reversalOfId })) };
  }

  async listPayments(req: Request, q: z.output<typeof PaymentListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.payments.list(contextOf(req), { customerId: q.customerId, status: q.status, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined }, q);
    return { data: rows.map(toPaymentDto), meta: pageMeta(q, total) };
  }

  async getPayment(req: Request, id: string): Promise<EndpointResult> {
    return { data: toPaymentDto(await this.payments.get(contextOf(req), id)) };
  }

  recordPayment(req: Request, res: Response, body: z.output<typeof PaymentCreateBody>): Promise<EndpointResult> {
    return idempotentCreate(req, res, 'customer-payments.create', body, async (txc) => toPaymentDto(await this.payments.recordIn(txc, body)));
  }

  async allocatePayment(req: Request, id: string, body: z.output<typeof AllocationBody>): Promise<EndpointResult> {
    return { data: toPaymentDto(await this.payments.allocate(contextOf(req), id, body.allocations)) };
  }

  async voidPayment(req: Request, id: string, reason: string): Promise<EndpointResult> {
    return { data: toPaymentDto(await this.payments.void(contextOf(req), id, reason)) };
  }
}
