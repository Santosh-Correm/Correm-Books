import type { Request, Response } from 'express';
import { contextOf } from '../../../common/http/context.js';
import type { EndpointResult } from '../../../common/http/endpoint.js';
import { pageMeta } from '../../../common/pagination/pagination.js';
import type { z } from '../../../openapi/zod.js';
import type { EInvoiceService } from '../services/e-invoice.service.js';
import type { EInvoiceCancelBody, EInvoiceListQuery, EInvoicePayloadQuery, EInvoicePendingQuery, EInvoiceRecordBody } from '../validators/gst-return.schema.js';

/** HTTP layer of e-invoicing records. */
export class EInvoiceController {
  constructor(private readonly einvoices: EInvoiceService) {}

  async status(req: Request, type: 'invoice' | 'credit_note', id: string): Promise<EndpointResult> {
    return { data: await this.einvoices.status(contextOf(req), type, id) };
  }

  async payload(req: Request, res: Response, type: 'invoice' | 'credit_note', id: string, q: z.output<typeof EInvoicePayloadQuery>): Promise<EndpointResult> {
    const p = await this.einvoices.payload(contextOf(req), type, id);
    if (q.format === 'file') {
      // The IRP bulk upload takes a JSON array of documents.
      const safe = p.documentNumber.replace(/[^A-Za-z0-9_-]/g, '_');
      res.status(200).type('application/json; charset=utf-8').attachment(`e-invoice_${safe}_for_IRP_upload.json`).send(`[${p.json}]`);
      return undefined;
    }
    return { data: p };
  }

  async list(req: Request, q: z.output<typeof EInvoiceListQuery>): Promise<EndpointResult> {
    const { rows, total } = await this.einvoices.list(contextOf(req), q, q);
    return { data: rows, meta: pageMeta(q, total) };
  }

  async pending(req: Request, q: z.output<typeof EInvoicePendingQuery>): Promise<EndpointResult> {
    const { rows, total, enabled } = await this.einvoices.pending(contextOf(req), q, q);
    return { data: rows, meta: { ...pageMeta(q, total), eInvoicingEnabled: enabled } };
  }

  async get(req: Request, id: string): Promise<EndpointResult> {
    return { data: await this.einvoices.get(contextOf(req), id) };
  }

  async record(req: Request, body: z.output<typeof EInvoiceRecordBody>): Promise<EndpointResult> {
    return { data: await this.einvoices.record(contextOf(req), body) };
  }

  async cancel(req: Request, id: string, body: z.output<typeof EInvoiceCancelBody>): Promise<EndpointResult> {
    return { data: await this.einvoices.cancel(contextOf(req), id, body) };
  }
}
