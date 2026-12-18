import { PageQuerySchema } from '../../../common/pagination/pagination.js';
import { IsoDate } from '../../../common/validation/fields.js';
import { z } from '../../../openapi/zod.js';

export const ReturnsOverviewQuery = z.object({
  fy: z.coerce.number().int().min(2017).max(2100).optional().openapi({ description: 'Start year of the GST financial year (April–March); defaults to the current one' }),
});

export const ReturnPeriodQuery = z.object({
  from: IsoDate.openapi({ description: 'First day of the return period (a month, or a GST quarter)' }),
  to: IsoDate.openapi({ description: 'Last day of the return period' }),
});

export const GSTR1_SECTIONS = ['b2b', 'b2cl', 'b2cs', 'exp', 'cdnr', 'cdnur', 'nil', 'hsn', 'docs'] as const;

export const Gstr1ExportQuery = ReturnPeriodQuery.extend({
  format: z.enum(['json', 'csv']).openapi({ description: 'json: the GST offline tool format (a draft to validate in the offline tool); csv: one section' }),
  section: z.enum(GSTR1_SECTIONS).optional().openapi({ description: 'Section for format=csv' }),
});

export const Gstr3bExportQuery = ReturnPeriodQuery.extend({ format: z.enum(['csv']).default('csv') });

export const FilingBody = z
  .object({
    returnType: z.enum(['gstr1', 'gstr3b']),
    from: IsoDate,
    to: IsoDate,
    filedOn: IsoDate.openapi({ description: 'Date the return was filed on the GST portal (not in the future, not before the period ends)' }),
    arn: z.string().trim().max(30).optional().nullable().openapi({ description: 'Acknowledgement reference number shown by the GST portal (15 letters and digits)', example: 'AA2711260123456' }),
    notes: z.string().trim().max(1000).optional().nullable(),
  })
  .strict();

export const DocumentTypeParams = z.object({ documentType: z.enum(['invoice', 'credit_note']), id: z.uuid() });

export const EInvoicePayloadQuery = z.object({
  format: z.enum(['json', 'file']).default('json').openapi({ description: 'file: download the INV-01 JSON (requires the GST export permission)' }),
});

export const EInvoiceListQuery = PageQuerySchema.extend({
  status: z.enum(['active', 'cancelled']).default('active'),
  from: IsoDate.optional().openapi({ description: 'Document date from' }),
  to: IsoDate.optional().openapi({ description: 'Document date to' }),
});

export const EInvoicePendingQuery = PageQuerySchema.extend({
  from: IsoDate.optional().openapi({ description: 'Document date from' }),
  to: IsoDate.optional().openapi({ description: 'Document date to' }),
});

export const EInvoiceRecordBody = z
  .object({
    documentType: z.enum(['invoice', 'credit_note']),
    documentId: z.uuid(),
    irn: z.string().trim().min(1).max(80).openapi({ description: 'Invoice Reference Number from the IRP: 64 hexadecimal characters' }),
    ackNumber: z.string().trim().min(1).max(30).openapi({ description: 'Acknowledgement number from the IRP (digits)' }),
    ackDate: z.string().trim().min(10).max(40).openapi({ description: 'Acknowledgement date, YYYY-MM-DD or YYYY-MM-DDTHH:mm (India time)', example: '2026-12-01T10:15' }),
    signedQrCode: z.string().trim().max(8000).optional().nullable().openapi({ description: 'Signed QR code text returned by the IRP' }),
  })
  .strict();

export const EInvoiceCancelBody = z
  .object({
    version: z.number().int().min(1),
    reason: z.enum(['1', '2', '3', '4']).openapi({ description: 'IRP reason code: 1 Duplicate, 2 Data entry mistake, 3 Order cancelled, 4 Others' }),
    remarks: z.string().trim().min(1).max(100).openapi({ description: 'Cancellation remarks as entered on the IRP (max 100 characters)' }),
  })
  .strict();
