import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { idempotentCreate } from '../../../common/http/idempotent.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import { toDbDate } from '../../../common/utils/db-values.js';
import type { z } from '../../../openapi/zod.js';
import { toCreditNoteDto, toCreditNoteSummaryDto } from '../dto/credit-note.dto.js';
import type { CreditNoteService } from '../services/credit-note.service.js';
import type { CreditApplyBody, CreditNoteCreateInput, CreditNoteListQuery, CreditNoteUpdateInput, CreditRefundBody } from '../validators/credit-note.schema.js';

/** HTTP layer of credit notes (Module 3). */
export class CreditNoteController {
  constructor(private readonly notes: CreditNoteService) {}

  async list(req: Request, q: z.output<typeof CreditNoteListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.notes.list(
      contextOf(req),
      { status: q.status, customerId: q.customerId, invoiceId: q.invoiceId, search: q.search, from: q.from ? toDbDate(q.from) : undefined, to: q.to ? toDbDate(q.to) : undefined },
      q,
    );
    return { data: rows.map(toCreditNoteSummaryDto), meta: pageMeta(q, total) };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: toCreditNoteDto(await this.notes.get(contextOf(req), id)) };
  }

  async create(req: Request, body: CreditNoteCreateInput): Promise<EndpointResult> {
    return { data: toCreditNoteDto(await this.notes.create(contextOf(req), body)) };
  }

  async update(req: Request, id: string, body: CreditNoteUpdateInput): Promise<EndpointResult> {
    return { data: toCreditNoteDto(await this.notes.update(contextOf(req), id, body)) };
  }

  async delete(req: Request, id: string): Promise<EndpointResult> {
    await this.notes.delete(contextOf(req), id);
    return undefined;
  }

  async approve(req: Request, id: string, version: number): Promise<EndpointResult> {
    return { data: toCreditNoteDto(await this.notes.approve(contextOf(req), id, version)) };
  }

  async apply(req: Request, id: string, body: z.output<typeof CreditApplyBody>): Promise<EndpointResult> {
    return { data: toCreditNoteDto(await this.notes.apply(contextOf(req), id, body.applications, body.appliedDate)) };
  }

  async removeApplication(req: Request, id: string, applicationId: string): Promise<EndpointResult> {
    return { data: toCreditNoteDto(await this.notes.removeApplication(contextOf(req), id, applicationId)) };
  }

  refund(req: Request, res: Response, id: string, body: z.output<typeof CreditRefundBody>): Promise<EndpointResult> {
    return idempotentCreate(req, res, `credit-notes.refund:${id}`, body, async (txc) => toCreditNoteDto(await this.notes.refundIn(txc, id, body)));
  }

  async voidRefund(req: Request, id: string, refundId: string, reason: string): Promise<EndpointResult> {
    return { data: toCreditNoteDto(await this.notes.voidRefund(contextOf(req), id, refundId, reason)) };
  }

  async void(req: Request, id: string, reason: string): Promise<EndpointResult> {
    return { data: toCreditNoteDto(await this.notes.void(contextOf(req), id, reason)) };
  }
}
