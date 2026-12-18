import { z } from '../../../openapi/zod.js';

export const EInvoiceRecordDto = z
  .object({
    id: z.string(),
    documentType: z.enum(['invoice', 'credit_note']),
    documentId: z.string(),
    documentNumber: z.string(),
    documentDate: z.string(),
    documentStatus: z.string(),
    documentTotal: z.string(),
    customerId: z.string(),
    customerName: z.string(),
    irn: z.string(),
    ackNumber: z.string(),
    ackDate: z.string(),
    signedQrCode: z.string().nullable(),
    status: z.enum(['active', 'cancelled']),
    cancelReason: z.string().nullable(),
    cancelReasonLabel: z.string().nullable(),
    cancelRemarks: z.string().nullable(),
    cancelledAt: z.string().nullable(),
    cancelledBy: z.string().nullable(),
    recordedBy: z.string(),
    recordedAt: z.string(),
    version: z.number().int(),
    enteredManually: z.literal(true).openapi({ description: 'Always true: the IRN details were entered by a user.' }),
    verifiedWithIrp: z.literal(false).openapi({ description: 'Always false: CORREM BOOKS is not connected to the Invoice Registration Portal.' }),
  })
  .openapi('EInvoiceRecord');

export const EInvoiceStatusDto = z
  .object({
    documentType: z.enum(['invoice', 'credit_note']),
    documentId: z.string(),
    documentNumber: z.string(),
    enabled: z.boolean().openapi({ description: 'e-Invoicing is turned on in the organisation settings.' }),
    applicable: z.boolean(),
    reasons: z.array(z.string()),
    canRecord: z.boolean(),
    active: z.union([EInvoiceRecordDto, z.null()]),
    records: z.array(EInvoiceRecordDto),
    note: z.string(),
  })
  .openapi('EInvoiceStatus');

export const EInvoicePayloadDto = z
  .object({
    documentType: z.enum(['invoice', 'credit_note']),
    documentId: z.string(),
    documentNumber: z.string(),
    schemaVersion: z.literal('1.1'),
    json: z.string().openapi({ description: 'INV-01 JSON text (schema 1.1) for the user to upload on the IRP; amounts are exact JSON numbers' }),
    problems: z.array(z.object({ field: z.string(), message: z.string() })),
    ready: z.boolean(),
    note: z.string(),
  })
  .openapi('EInvoicePayload');

export const EInvoicePendingDto = z
  .object({
    documentType: z.enum(['invoice', 'credit_note']),
    documentId: z.string(),
    number: z.string(),
    date: z.string(),
    customerId: z.string(),
    customerName: z.string(),
    gstTreatment: z.string(),
    total: z.string(),
  })
  .openapi('EInvoicePendingDocument');
