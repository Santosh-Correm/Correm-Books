import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ApiRouter } from '../../../common/http/endpoint.js';
import { PageMetaSchema } from '../../../common/pagination/pagination.js';
import { IdParam } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';
import { PERMISSION, requirePermission, type PermissionTagged } from '../../../platform/permissions/access.middleware.js';
import type { SecurityEventService } from '../../../platform/security-events/security-events.service.js';
import type { EInvoiceController } from '../controllers/e-invoice.controller.js';
import type { GstReturnController } from '../controllers/gst-return.controller.js';
import { EInvoicePayloadDto, EInvoicePendingDto, EInvoiceRecordDto, EInvoiceStatusDto } from '../dto/e-invoice.dto.js';
import { FilingDto, Gstr1Dto, Gstr3bDto, GstReturnsOverviewDto } from '../dto/gst-return.dto.js';
import {
  DocumentTypeParams, EInvoiceCancelBody, EInvoiceListQuery, EInvoicePayloadQuery, EInvoicePendingQuery, EInvoiceRecordBody, FilingBody, Gstr1ExportQuery,
  Gstr3bExportQuery, ReturnPeriodQuery, ReturnsOverviewQuery,
} from '../validators/gst-return.schema.js';

const tags = ['GST returns and e-invoicing'];

const NOT_CONNECTED = 'CORREM BOOKS is not connected to the GST portal or the Invoice Registration Portal: nothing is uploaded, filed or verified from here.';

/** gst:view, or gst:export when the request downloads a file (query `format` is one of `fileFormats`). */
function viewOrExport(events: SecurityEventService, fileFormats: readonly string[]): RequestHandler[] {
  const view = requirePermission(events, 'gst', 'view');
  const exportFile = requirePermission(events, 'gst', 'export');
  const handler: PermissionTagged = (req: Request, res: Response, next: NextFunction) => (typeof req.query['format'] === 'string' && fileFormats.includes(req.query['format']) ? exportFile : view)(req, res, next);
  handler[PERMISSION] = `gst:view (format=${fileFormats.join('|')}: gst:export)`;
  return [handler];
}

/** GST returns (GSTR-1, GSTR-3B), filing records and e-invoice records (mounted under /api/v1). */
export function registerGstReturnRoutes(api: ApiRouter, returns: GstReturnController, einvoices: EInvoiceController, events: SecurityEventService): void {
  const view = [requirePermission(events, 'gst', 'view')];

  // ---- returns ------------------------------------------------------------------------------------
  api.endpoint({
    method: 'get', path: '/gst/returns', summary: 'GST return periods of a financial year with their filing records', tags, auth: 'session',
    description: NOT_CONNECTED, query: ReturnsOverviewQuery, middleware: view,
    success: { status: 200, description: 'Return periods', schema: GstReturnsOverviewDto },
    errors: [400, 401, 403], handler: (req, { query }) => returns.overview(req, query),
  });
  api.endpoint({
    method: 'get', path: '/gst/returns/gstr1', summary: 'GSTR-1 prepared from approved invoices and credit notes of a period', tags, auth: 'session',
    description: `Sections B2B, B2CL, B2CS, EXP, CDNR, CDNUR, NIL, HSN summary and documents issued, with warnings. ${NOT_CONNECTED}`,
    query: ReturnPeriodQuery, middleware: view,
    success: { status: 200, description: 'GSTR-1', schema: Gstr1Dto },
    errors: [400, 401, 403, 422], handler: (req, { query }) => returns.gstr1(req, query),
  });
  api.endpoint({
    method: 'get', path: '/gst/returns/gstr1/export', summary: 'Download GSTR-1: offline-tool JSON (draft) or one section as CSV', tags, auth: 'session',
    description: `format=json gives a file in the GST offline tool's JSON shape. It is a draft: import and validate it in the GST offline tool before uploading it yourself. ${NOT_CONNECTED}`,
    query: Gstr1ExportQuery, middleware: [requirePermission(events, 'gst', 'export')],
    success: { status: 200, description: 'File', contentType: 'application/octet-stream' },
    errors: [400, 401, 403, 422], handler: (req, { query }, res) => returns.gstr1Export(req, res, query),
  });
  api.endpoint({
    method: 'get', path: '/gst/returns/gstr3b', summary: 'GSTR-3B prepared from approved documents of a period, reconciled with the GST ledger accounts', tags, auth: 'session',
    description: `Tables 3.1, 3.2, 4 and 5, an informational tax payable summary and a reconciliation with the ledger. ${NOT_CONNECTED}`,
    query: ReturnPeriodQuery, middleware: view,
    success: { status: 200, description: 'GSTR-3B', schema: Gstr3bDto },
    errors: [400, 401, 403, 422], handler: (req, { query }) => returns.gstr3b(req, query),
  });
  api.endpoint({
    method: 'get', path: '/gst/returns/gstr3b/export', summary: 'Download GSTR-3B figures as CSV', tags, auth: 'session',
    query: Gstr3bExportQuery, middleware: [requirePermission(events, 'gst', 'export')],
    success: { status: 200, description: 'CSV file', contentType: 'text/csv' },
    errors: [400, 401, 403, 422], handler: (req, { query }, res) => returns.gstr3bExport(req, res, query),
  });
  api.endpoint({
    method: 'post', path: '/gst/returns/filings', summary: 'Record that a return was filed on the GST portal (entered by the user)', tags, auth: 'session',
    description: `Stores the ARN and filing date the user gives, with the figures prepared now. Invoices and credit notes dated in a period with a recorded GSTR-1 can no longer be approved or voided. ${NOT_CONNECTED}`,
    body: FilingBody, middleware: [requirePermission(events, 'gst', 'approve')],
    success: { status: 201, description: 'Filing recorded', schema: FilingDto },
    errors: [400, 401, 403, 409, 422], handler: (req, { body }) => returns.recordFiling(req, body),
  });
  api.endpoint({
    method: 'delete', path: '/gst/returns/filings/:id', summary: 'Undo a filing record entered by mistake (audited)', tags, auth: 'session',
    params: IdParam, middleware: [requirePermission(events, 'gst', 'approve')],
    success: { status: 204, description: 'Filing record removed' },
    errors: [400, 401, 403, 404], handler: (req, { params }) => returns.undoFiling(req, params.id),
  });

  // ---- e-invoicing --------------------------------------------------------------------------------
  api.endpoint({
    method: 'get', path: '/gst/e-invoices/pending', summary: 'Approved documents for registered, SEZ and export customers without an e-invoice record', tags, auth: 'session',
    query: EInvoicePendingQuery, middleware: view,
    success: { status: 200, description: 'Documents', schema: z.array(EInvoicePendingDto), meta: PageMetaSchema.extend({ eInvoicingEnabled: z.boolean() }) },
    errors: [400, 401, 403], handler: (req, { query }) => einvoices.pending(req, query),
  });
  api.endpoint({
    method: 'get', path: '/gst/e-invoices', summary: 'Recorded e-invoice (IRN) details, active or cancelled', tags, auth: 'session',
    query: EInvoiceListQuery, middleware: view,
    success: { status: 200, description: 'Records', schema: z.array(EInvoiceRecordDto), meta: PageMetaSchema },
    errors: [400, 401, 403], handler: (req, { query }) => einvoices.list(req, query),
  });
  api.endpoint({
    method: 'get', path: '/gst/e-invoices/documents/:documentType/:id', summary: 'e-Invoice status of an invoice or credit note', tags, auth: 'session',
    params: DocumentTypeParams, middleware: view,
    success: { status: 200, description: 'Status', schema: EInvoiceStatusDto },
    errors: [400, 401, 403, 404], handler: (req, { params }) => einvoices.status(req, params.documentType, params.id),
  });
  api.endpoint({
    method: 'get', path: '/gst/e-invoices/documents/:documentType/:id/json', summary: 'e-Invoice JSON (INV-01 schema 1.1) for the user to upload on the IRP', tags, auth: 'session',
    description: `Lists the problems the IRP would reject. format=file downloads it. ${NOT_CONNECTED}`,
    params: DocumentTypeParams, query: EInvoicePayloadQuery, middleware: viewOrExport(events, ['file']),
    success: { status: 200, description: 'e-Invoice JSON', schema: EInvoicePayloadDto },
    errors: [400, 401, 403, 404, 422], handler: (req, { params, query }, res) => einvoices.payload(req, res, params.documentType, params.id, query),
  });
  api.endpoint({
    method: 'get', path: '/gst/e-invoices/:id', summary: 'One e-invoice record', tags, auth: 'session',
    params: IdParam, middleware: view,
    success: { status: 200, description: 'Record', schema: EInvoiceRecordDto },
    errors: [400, 401, 403, 404], handler: (req, { params }) => einvoices.get(req, params.id),
  });
  api.endpoint({
    method: 'post', path: '/gst/e-invoices', summary: 'Record the IRN the IRP gave for an invoice or credit note (entered by the user)', tags, auth: 'session',
    description: `The IRN (64 hexadecimal characters), acknowledgement number and date, and optionally the signed QR code, as received from the IRP. One active record per document. ${NOT_CONNECTED}`,
    body: EInvoiceRecordBody, middleware: [requirePermission(events, 'gst', 'edit')],
    success: { status: 201, description: 'Recorded', schema: EInvoiceRecordDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { body }) => einvoices.record(req, body),
  });
  api.endpoint({
    method: 'post', path: '/gst/e-invoices/:id/cancel', summary: 'Record that the IRN was cancelled on the IRP', tags, auth: 'session',
    description: 'The IRP allows cancelling an IRN within 24 hours of its generation; this record does not enforce or verify that.',
    params: IdParam, body: EInvoiceCancelBody, middleware: [requirePermission(events, 'gst', 'edit')],
    success: { status: 200, description: 'Cancellation recorded', schema: EInvoiceRecordDto },
    errors: [400, 401, 403, 404, 409, 422], handler: (req, { params, body }) => einvoices.cancel(req, params.id, body),
  });
}
