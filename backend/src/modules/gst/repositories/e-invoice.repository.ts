import type { TenantDb } from '../../../database/prisma-client.js';
import type { EInvoiceDocumentType, EInvoiceRecord, EInvoiceStatus, GstTreatment, Prisma } from '../../../generated/tenant/client.js';

const RECORD_INCLUDE = {
  invoice: { select: { id: true, invoiceNumber: true, invoiceDate: true, total: true, status: true, customer: { select: { id: true, displayName: true } } } },
  creditNote: { select: { id: true, creditNoteNumber: true, creditNoteDate: true, total: true, status: true, customer: { select: { id: true, displayName: true } } } },
} satisfies Prisma.EInvoiceRecordInclude;

export type EInvoiceRecordFull = Prisma.EInvoiceRecordGetPayload<{ include: typeof RECORD_INCLUDE }>;

const SALES_LINES = { orderBy: { lineNumber: 'asc' as const }, include: { taxRate: { select: { kind: true } }, item: { select: { itemType: true } } } };
const CUSTOMER = { select: { displayName: true, companyName: true, email: true, phone: true, mobile: true, addresses: true } } as const;

export type EInvoiceInvoiceRow = Prisma.InvoiceGetPayload<{ include: { customer: typeof CUSTOMER; lines: typeof SALES_LINES } }>;
export type EInvoiceCreditNoteRow = Prisma.CreditNoteGetPayload<{ include: { customer: typeof CUSTOMER; lines: typeof SALES_LINES; invoice: { select: { invoiceNumber: true; invoiceDate: true } } } }>;

export interface PendingDocumentRow {
  documentType: EInvoiceDocumentType;
  id: string;
  number: string;
  date: Date;
  customerId: string;
  customerName: string;
  gstTreatment: GstTreatment;
  total: Prisma.Decimal;
}

/** e-Invoice records (IRN details entered by the user) and the documents they belong to. */
export class EInvoiceRepository {
  find(db: TenantDb, organisationId: number, id: string): Promise<EInvoiceRecordFull | null> {
    return db.eInvoiceRecord.findFirst({ where: { organisationId, id }, include: RECORD_INCLUDE });
  }

  forDocument(db: TenantDb, organisationId: number, type: EInvoiceDocumentType, documentId: string): Promise<EInvoiceRecordFull[]> {
    return db.eInvoiceRecord.findMany({
      where: { organisationId, documentType: type, ...(type === 'invoice' ? { invoiceId: documentId } : { creditNoteId: documentId }) },
      include: RECORD_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });
  }

  active(db: TenantDb, organisationId: number, type: EInvoiceDocumentType, documentId: string): Promise<EInvoiceRecord | null> {
    return db.eInvoiceRecord.findFirst({ where: { organisationId, documentType: type, status: 'active', ...(type === 'invoice' ? { invoiceId: documentId } : { creditNoteId: documentId }) } });
  }

  async list(db: TenantDb, organisationId: number, f: { status: EInvoiceStatus; from?: Date | undefined; to?: Date | undefined }, skip: number, take: number) {
    const dateRange = f.from || f.to ? { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } : undefined;
    const where: Prisma.EInvoiceRecordWhereInput = {
      organisationId,
      status: f.status,
      ...(dateRange ? { OR: [{ invoice: { invoiceDate: dateRange } }, { creditNote: { creditNoteDate: dateRange } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      db.eInvoiceRecord.findMany({ where, include: RECORD_INCLUDE, orderBy: [{ ackDate: 'desc' }, { id: 'desc' }], skip, take }),
      db.eInvoiceRecord.count({ where }),
    ]);
    return { rows, total };
  }

  create(db: TenantDb, data: Prisma.EInvoiceRecordUncheckedCreateInput): Promise<EInvoiceRecord> {
    return db.eInvoiceRecord.create({ data });
  }

  async update(db: TenantDb, organisationId: number, id: string, version: number, data: Prisma.EInvoiceRecordUncheckedUpdateManyInput): Promise<number> {
    return (await db.eInvoiceRecord.updateMany({ where: { organisationId, id, version }, data: { ...data, version: { increment: 1 } } })).count;
  }

  /** Locks the invoice or credit note row, so IRN records and voids of one document serialise. */
  async lockDocument(db: TenantDb, organisationId: number, type: EInvoiceDocumentType, id: string): Promise<boolean> {
    const rows =
      type === 'invoice'
        ? await db.$queryRaw<{ id: string }[]>`SELECT id FROM invoices WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`
        : await db.$queryRaw<{ id: string }[]>`SELECT id FROM credit_notes WHERE id = ${id}::uuid AND organisation_id = ${organisationId} FOR UPDATE`;
    return rows.length === 1;
  }

  invoice(db: TenantDb, organisationId: number, id: string): Promise<EInvoiceInvoiceRow | null> {
    return db.invoice.findFirst({ where: { organisationId, id }, include: { customer: CUSTOMER, lines: SALES_LINES } });
  }

  creditNote(db: TenantDb, organisationId: number, id: string): Promise<EInvoiceCreditNoteRow | null> {
    return db.creditNote.findFirst({ where: { organisationId, id }, include: { customer: CUSTOMER, lines: SALES_LINES, invoice: { select: { invoiceNumber: true, invoiceDate: true } } } });
  }

  /**
   * Approved, not void invoices and credit notes to customers reported on the
   * IRP that have no e-invoice record yet, newest first.
   */
  async pending(db: TenantDb, organisationId: number, treatments: readonly GstTreatment[], f: { from?: Date | undefined; to?: Date | undefined }, skip: number, take: number) {
    const range = f.from || f.to ? { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } : undefined;
    const invWhere: Prisma.InvoiceWhereInput = { organisationId, status: { notIn: ['draft', 'void'] }, gstTreatment: { in: [...treatments] }, eInvoices: { none: {} }, ...(range ? { invoiceDate: range } : {}) };
    const cnWhere: Prisma.CreditNoteWhereInput = { organisationId, status: { notIn: ['draft', 'void'] }, gstTreatment: { in: [...treatments] }, eInvoices: { none: {} }, ...(range ? { creditNoteDate: range } : {}) };
    const [invoices, notes, invoiceCount, noteCount] = await Promise.all([
      db.invoice.findMany({ where: invWhere, select: { id: true, invoiceNumber: true, invoiceDate: true, customerId: true, gstTreatment: true, total: true, customer: { select: { displayName: true } } }, orderBy: [{ invoiceDate: 'desc' }, { invoiceNumber: 'desc' }], take: skip + take }),
      db.creditNote.findMany({ where: cnWhere, select: { id: true, creditNoteNumber: true, creditNoteDate: true, customerId: true, gstTreatment: true, total: true, customer: { select: { displayName: true } } }, orderBy: [{ creditNoteDate: 'desc' }, { creditNoteNumber: 'desc' }], take: skip + take }),
      db.invoice.count({ where: invWhere }),
      db.creditNote.count({ where: cnWhere }),
    ]);
    const rows: PendingDocumentRow[] = [
      ...invoices.map((i) => ({ documentType: 'invoice' as const, id: i.id, number: i.invoiceNumber, date: i.invoiceDate, customerId: i.customerId, customerName: i.customer.displayName, gstTreatment: i.gstTreatment, total: i.total })),
      ...notes.map((n) => ({ documentType: 'credit_note' as const, id: n.id, number: n.creditNoteNumber, date: n.creditNoteDate, customerId: n.customerId, customerName: n.customer.displayName, gstTreatment: n.gstTreatment, total: n.total })),
    ]
      .sort((a, b) => b.date.getTime() - a.date.getTime() || b.number.localeCompare(a.number))
      .slice(skip, skip + take);
    return { rows, total: invoiceCount + noteCount };
  }
}
