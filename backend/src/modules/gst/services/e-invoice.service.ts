import { businessRule, notFound } from '../../../common/errors/app-error.js';
import { registerUniqueConstraint } from '../../../common/errors/database-errors.js';
import { assertVersionedUpdate, type ServiceContext, type TxContext } from '../../../common/http/context.js';
import { offsetOf, type PageQuery } from '../../../common/pagination/pagination.js';
import { fromDbDate, money, plain, plainOrNull, toDbDate } from '../../../common/utils/db-values.js';
import { inTransaction } from '../../../database/transaction-manager.js';
import type { EInvoiceDocumentType, OrgSettings } from '../../../generated/tenant/client.js';
import { auditService } from '../../security/index.js';
import { settingsService } from '../../settings/index.js';
import { buildEInvoice, eInvoiceReasons, EINVOICE_TREATMENTS, type EInvoiceAddress, type EInvoiceSource } from '../domain/e-invoice.js';
import { stringifyExact } from '../domain/gst-json.js';
import { ACK_NUMBER_RE, IRN_CANCEL_REASONS, normaliseIrn, parseAckDate, SIGNED_QR_RE, type IrnCancelReason } from '../domain/gst-references.js';
import { isServiceCode } from '../domain/uqc.js';
import { EInvoiceRepository, type EInvoiceCreditNoteRow, type EInvoiceInvoiceRow, type EInvoiceRecordFull } from '../repositories/e-invoice.repository.js';

registerUniqueConstraint('e_invoice_records_irn_key', 'This IRN is already recorded in your books.', 'irn');

export const EINVOICE_NOTE =
  'CORREM BOOKS is not connected to the Invoice Registration Portal (IRP). Download the e-invoice JSON, upload it on the IRP yourself, then record the IRN, acknowledgement and signed QR code you receive. Recorded details are entered manually and are not verified with the IRP.';

type Doc = { kind: 'invoice'; row: EInvoiceInvoiceRow } | { kind: 'credit_note'; row: EInvoiceCreditNoteRow };

const docNumber = (d: Doc) => (d.kind === 'invoice' ? d.row.invoiceNumber : d.row.creditNoteNumber);
const docDate = (d: Doc) => fromDbDate(d.kind === 'invoice' ? d.row.invoiceDate : d.row.creditNoteDate);
const isApproved = (d: Doc) => (d.kind === 'invoice' ? !['draft', 'void'].includes(d.row.status) : d.row.status === 'open' || d.row.status === 'closed');

export function toEInvoiceRecordDto(r: EInvoiceRecordFull) {
  const doc = r.documentType === 'invoice' ? r.invoice : r.creditNote;
  const number = r.invoice?.invoiceNumber ?? r.creditNote?.creditNoteNumber ?? '';
  const date = r.invoice ? fromDbDate(r.invoice.invoiceDate) : r.creditNote ? fromDbDate(r.creditNote.creditNoteDate) : '';
  return {
    id: r.id,
    documentType: r.documentType,
    documentId: r.invoiceId ?? r.creditNoteId ?? '',
    documentNumber: number,
    documentDate: date,
    documentStatus: doc?.status ?? '',
    documentTotal: doc ? money(doc.total) : '0.00',
    customerId: doc?.customer.id ?? '',
    customerName: doc?.customer.displayName ?? '',
    irn: r.irn,
    ackNumber: r.ackNumber,
    ackDate: r.ackDate.toISOString(),
    signedQrCode: r.signedQrCode,
    status: r.status,
    cancelReason: r.cancelReason,
    cancelReasonLabel: r.cancelReason ? ((IRN_CANCEL_REASONS as Record<string, string | undefined>)[r.cancelReason] ?? r.cancelReason) : null,
    cancelRemarks: r.cancelRemarks,
    cancelledAt: r.cancelledAt?.toISOString() ?? null,
    cancelledBy: r.cancelledBy,
    recordedBy: r.recordedBy,
    recordedAt: r.createdAt.toISOString(),
    version: r.version,
    enteredManually: true as const,
    verifiedWithIrp: false as const,
  };
}

function addressFromSnapshot(v: unknown): EInvoiceAddress | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === 'string' && o[k] ? o[k] : null);
  return { line1: s('line1'), line2: s('line2'), city: s('city'), stateCode: s('stateCode'), postalCode: s('postalCode') };
}

function defaultBillingAddress(addresses: EInvoiceInvoiceRow['customer']['addresses']): EInvoiceAddress | null {
  const a = addresses.find((x) => x.kind === 'billing' && x.isDefault) ?? addresses.find((x) => x.kind === 'billing');
  return a ? { line1: a.line1, line2: a.line2, city: a.city, stateCode: a.stateCode, postalCode: a.postalCode } : null;
}

/**
 * Module 8 — e-invoicing records. The e-invoice JSON is prepared from an
 * approved document for the user to upload on the IRP; the IRN details the IRP
 * returns are recorded by the user. A document with an active IRN cannot be
 * voided until its cancellation on the IRP is recorded.
 */
export class EInvoiceService {
  constructor(private readonly repo = new EInvoiceRepository()) {}

  /** e-Invoice status of one document, for its detail page. */
  async status(ctx: ServiceContext, type: EInvoiceDocumentType, id: string) {
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const doc = await this.load(ctx, type, id);
    const records = await this.repo.forDocument(ctx.db, ctx.organisationId, type, id);
    const reasons = eInvoiceReasons(settings, { status: doc.row.status, approved: isApproved(doc), gstTreatment: doc.row.gstTreatment });
    const active = records.find((r) => r.status === 'active') ?? null;
    return {
      documentType: type,
      documentId: id,
      documentNumber: docNumber(doc),
      enabled: settings.eInvoicingEnabled,
      applicable: reasons.length === 0,
      reasons,
      canRecord: reasons.length === 0 && active === null,
      active: active ? toEInvoiceRecordDto(active) : null,
      records: records.map(toEInvoiceRecordDto),
      note: EINVOICE_NOTE,
    };
  }

  /** INV-01 JSON (schema 1.1) for the IRP and the problems found in it. */
  async payload(ctx: ServiceContext, type: EInvoiceDocumentType, id: string) {
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const doc = await this.load(ctx, type, id);
    const reasons = eInvoiceReasons(settings, { status: doc.row.status, approved: isApproved(doc), gstTreatment: doc.row.gstTreatment });
    if (reasons.length > 0) throw businessRule('e_invoice_not_applicable', reasons.join(' '), { reasons });
    const { payload, problems } = buildEInvoice(this.source(settings, doc));
    return { documentType: type, documentId: id, documentNumber: docNumber(doc), schemaVersion: '1.1' as const, json: stringifyExact(payload), problems, ready: problems.length === 0, note: EINVOICE_NOTE };
  }

  async get(ctx: Pick<TxContext, 'db' | 'organisationId'>, id: string) {
    const r = await this.repo.find(ctx.db, ctx.organisationId, id);
    if (!r) throw notFound('e-Invoice record');
    return toEInvoiceRecordDto(r);
  }

  async list(ctx: ServiceContext, f: { status: 'active' | 'cancelled'; from?: string | undefined; to?: string | undefined }, page: PageQuery) {
    const { rows, total } = await this.repo.list(ctx.db, ctx.organisationId, { status: f.status, from: f.from ? toDbDate(f.from) : undefined, to: f.to ? toDbDate(f.to) : undefined }, offsetOf(page), page.pageSize);
    return { rows: rows.map(toEInvoiceRecordDto), total };
  }

  /** Approved documents for registered, SEZ and export customers that have no e-invoice record yet. */
  async pending(ctx: ServiceContext, f: { from?: string | undefined; to?: string | undefined }, page: PageQuery) {
    const settings = await settingsService.get(ctx.db, ctx.organisationId);
    const { rows, total } = await this.repo.pending(ctx.db, ctx.organisationId, [...EINVOICE_TREATMENTS], { from: f.from ? toDbDate(f.from) : undefined, to: f.to ? toDbDate(f.to) : undefined }, offsetOf(page), page.pageSize);
    return {
      enabled: settings.eInvoicingEnabled,
      rows: rows.map((r) => ({ documentType: r.documentType, documentId: r.id, number: r.number, date: fromDbDate(r.date), customerId: r.customerId, customerName: r.customerName, gstTreatment: r.gstTreatment, total: money(r.total) })),
      total,
    };
  }

  /** Records the IRN details the user received from the IRP for a document. */
  async record(ctx: ServiceContext, input: { documentType: EInvoiceDocumentType; documentId: string; irn: string; ackNumber: string; ackDate: string; signedQrCode?: string | null | undefined }) {
    const irn = normaliseIrn(input.irn);
    if (!irn) throw businessRule('irn_invalid', 'An IRN has 64 characters, digits 0–9 and letters a–f, exactly as shown on the IRP.');
    const ackNumber = input.ackNumber.replace(/\s+/g, '');
    if (!ACK_NUMBER_RE.test(ackNumber)) throw businessRule('ack_number_invalid', 'The acknowledgement number has digits only, as shown on the IRP.');
    const ackDate = parseAckDate(input.ackDate);
    if (!ackDate) throw businessRule('ack_date_invalid', 'Enter the acknowledgement date (and time) shown on the IRP.');
    const qr = input.signedQrCode?.trim() ? input.signedQrCode.trim() : null;
    if (qr !== null && (qr.length > 8000 || !SIGNED_QR_RE.test(qr))) throw businessRule('signed_qr_invalid', 'Paste the signed QR code text exactly as the IRP returned it (a long text of letters, digits, "-", "_" and dots).');
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      if (!(await this.repo.lockDocument(tx, ctx.organisationId, input.documentType, input.documentId))) throw notFound(input.documentType === 'invoice' ? 'Invoice' : 'Credit note');
      const settings = await settingsService.get(tx, ctx.organisationId);
      const doc = await this.load(txc, input.documentType, input.documentId);
      const reasons = eInvoiceReasons(settings, { status: doc.row.status, approved: isApproved(doc), gstTreatment: doc.row.gstTreatment });
      if (reasons.length > 0) throw businessRule('e_invoice_not_applicable', reasons.join(' '), { reasons });
      if (await this.repo.active(tx, ctx.organisationId, input.documentType, input.documentId)) {
        throw businessRule('e_invoice_already_recorded', `${docNumber(doc)} already has an active IRN. Record its cancellation first if the IRP cancelled it.`);
      }
      const docStart = new Date(`${docDate(doc)}T00:00:00+05:30`);
      if (ackDate < docStart) throw businessRule('ack_date_invalid', 'The acknowledgement date cannot be before the document date.');
      if (ackDate.getTime() > Date.now() + 5 * 60_000) throw businessRule('ack_date_invalid', 'The acknowledgement date cannot be in the future.');
      const record = await this.repo.create(tx, {
        organisationId: ctx.organisationId,
        documentType: input.documentType,
        invoiceId: input.documentType === 'invoice' ? input.documentId : null,
        creditNoteId: input.documentType === 'credit_note' ? input.documentId : null,
        irn,
        ackNumber,
        ackDate,
        signedQrCode: qr,
        recordedBy: ctx.actor.name ?? ctx.actor.userId ?? 'Unknown user',
      });
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: `${input.documentType}.irn_recorded`,
        entityType: input.documentType,
        entityId: input.documentId,
        metadata: { eInvoiceRecordId: record.id, number: docNumber(doc), irn, ackNumber, ackDate: ackDate.toISOString(), enteredManually: true },
      });
      return this.get(txc, record.id);
    });
  }

  /** Records that the IRN was cancelled on the IRP (the IRP allows this within 24 hours; not enforced here). */
  async cancel(ctx: ServiceContext, id: string, input: { version: number; reason: IrnCancelReason; remarks: string }) {
    return inTransaction(ctx.db, async (tx) => {
      const txc = { ...ctx, db: tx };
      const before = await this.repo.find(tx, ctx.organisationId, id);
      if (!before) throw notFound('e-Invoice record');
      const documentId = before.invoiceId ?? before.creditNoteId ?? '';
      await this.repo.lockDocument(tx, ctx.organisationId, before.documentType, documentId);
      const r = await this.repo.find(tx, ctx.organisationId, id);
      if (!r) throw notFound('e-Invoice record');
      if (r.status !== 'active') throw businessRule('e_invoice_not_active', 'This IRN is already recorded as cancelled.');
      assertVersionedUpdate(
        await this.repo.update(tx, ctx.organisationId, id, input.version, { status: 'cancelled', cancelReason: input.reason, cancelRemarks: input.remarks.trim(), cancelledAt: new Date(), cancelledBy: ctx.actor.name ?? ctx.actor.userId ?? 'Unknown user' }),
        true,
        'e-Invoice record',
      );
      await auditService.record(tx, ctx.organisationId, ctx.actor, {
        action: `${r.documentType}.irn_cancellation_recorded`,
        entityType: r.documentType,
        entityId: documentId,
        metadata: { eInvoiceRecordId: id, irn: r.irn, reason: input.reason, reasonLabel: IRN_CANCEL_REASONS[input.reason], remarks: input.remarks.trim(), enteredManually: true },
      });
      return this.get(txc, id);
    });
  }

  /**
   * Refuses voiding a document whose IRN is active (called inside the
   * document's transaction, after the document row is locked).
   */
  async assertNoActiveIrn(ctx: TxContext, type: EInvoiceDocumentType, id: string): Promise<void> {
    const active = await this.repo.active(ctx.db, ctx.organisationId, type, id);
    if (active) {
      throw businessRule('e_invoice_active', 'This document has an active IRN. Cancel the IRN on the IRP and record the cancellation first.', { eInvoiceRecordId: active.id, irn: active.irn });
    }
  }

  // ---- internals ----------------------------------------------------------------

  private async load(ctx: Pick<TxContext, 'db' | 'organisationId'>, type: EInvoiceDocumentType, id: string): Promise<Doc> {
    if (type === 'invoice') {
      const row = await this.repo.invoice(ctx.db, ctx.organisationId, id);
      if (!row) throw notFound('Invoice');
      return { kind: 'invoice', row };
    }
    const row = await this.repo.creditNote(ctx.db, ctx.organisationId, id);
    if (!row) throw notFound('Credit note');
    return { kind: 'credit_note', row };
  }

  private source(s: OrgSettings, doc: Doc): EInvoiceSource {
    const d = doc.row;
    const c = d.customer;
    const address = doc.kind === 'invoice' ? (addressFromSnapshot(doc.row.billingAddress) ?? defaultBillingAddress(c.addresses)) : defaultBillingAddress(c.addresses);
    return {
      type: doc.kind,
      number: docNumber(doc),
      date: docDate(doc),
      taxInclusive: d.taxInclusive,
      seller: {
        gstin: s.gstin,
        legalName: s.legalName,
        tradeName: s.tradeName,
        stateCode: s.stateCode,
        address: { line1: s.addressLine1, line2: s.addressLine2, city: s.city, stateCode: s.stateCode, postalCode: s.postalCode },
        phone: s.phone,
        email: s.email,
      },
      buyer: { gstin: d.customerGstin, legalName: c.companyName ?? c.displayName, tradeName: c.companyName && c.companyName !== c.displayName ? c.displayName : null, treatment: d.gstTreatment, placeOfSupply: d.placeOfSupply, address, phone: c.phone ?? c.mobile, email: c.email },
      lines: d.lines.map((l) => ({
        description: l.description,
        hsnSac: l.hsnSac,
        isService: l.item ? l.item.itemType === 'service' : isServiceCode(l.hsnSac),
        quantity: plain(l.quantity),
        unit: l.unit,
        rate: plain(l.rate),
        ratePercent: l.taxRate?.kind === 'gst' ? plainOrNull(l.taxRatePercent) : '0',
        gross: money(l.grossAmount),
        discount: money(l.discountAmount),
        taxable: money(l.taxableAmount),
        cgst: money(l.cgstAmount),
        sgst: money(l.sgstAmount),
        igst: money(l.igstAmount),
        total: money(l.totalAmount),
      })),
      totals: { taxable: money(d.taxableTotal), cgst: money(d.cgstTotal), sgst: money(d.sgstTotal), igst: money(d.igstTotal), roundOff: money(d.roundOff), total: money(d.total) },
      original: doc.kind === 'credit_note' && doc.row.invoice ? { number: doc.row.invoice.invoiceNumber, date: fromDbDate(doc.row.invoice.invoiceDate) } : null,
    };
  }
}

export const eInvoiceService = new EInvoiceService();
